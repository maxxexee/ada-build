//// Glasswing — an asset spending policy for a ContractsLibrary smart wallet.
////
//// A delegated withdraw-0 script that caps the wallet's native-asset outflow:
//// at most `per_payment_max` per transaction and `period_max` per fixed
//// `interval`-millisecond period. Periods are `[start, end)` buckets anchored
//// to fixed multiples of `interval` in POSIX milliseconds, so the window never
//// slips when nothing is spent early in a cycle.
////
//// The mutable state lives in the wallet datum's `spenders` map, keyed by this
//// script's hash, with the same shape ContractsLibrary uses for its lovelace
//// period limit: `SpendingPeriodState { period, acc_spend }`.
////
//// The policy counts one asset only. Other assets, including lovelace, are
//// outside its scope; pair it with `asset_allow_list`, `fee_cap` and
//// `full_recipient_allow_list` to bound what else the wallet can move and to
//// whom.
////
//// Every spend also charges a settlement fee of `fee_bps` basis points of the
//// merchant payment. The fee is not paid as its own output on every spend: an
//// output can never carry less than min UTxO, so a 25 bps fee on a small
//// payment would cost more in attached lovelace than it collects. Instead the
//// fee accrues in `acc_fee` and is swept in one output to `fee_credential` on
//// the first spend after the accrued amount reaches `sweep_min`. Accrual below
//// `sweep_min` is waived when the vault is closed, because closing does not run
//// this withdrawal.

use aiken/collection/list
use aiken/crypto.{ScriptHash}
use aiken/interval
use aiken/interval.{Finite}
use cardano/address.{
  Credential, Script, VerificationKey, from_script, from_verification_key,
}
use cardano/assets
use cardano/assets.{AssetName, Assets, PolicyId, quantity_of}
use cardano/certificate.{Certificate, RegisterCredential}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/smart_wallet/checks.{sum_at_credential}
use contracts_library/smart_wallet/types.{WalletDatum}
use contracts_library/smart_wallet/withdrawal

/// Mutable state: `period` is the end (POSIX ms) of the charged period, a fixed
/// multiple of the script's `interval`; `0` means no period has started yet.
/// `acc_spend` is the merchant amount spent so far in that period. `acc_fee` is
/// the settlement fee accrued since the last sweep, always below `sweep_min`
/// once the transition is accepted.
pub type SpendingPeriodState {
  period: Int,
  acc_spend: Int,
  acc_fee: Int,
}

/// The initial state a wallet must store when adding this script.
pub fn initial_state_valid(data: Data) -> Bool {
  expect state: SpendingPeriodState = data
  and {
    state.period == 0,
    state.acc_spend == 0,
    state.acc_fee == 0,
  }
}

/// Parameters are usable when the period length is positive, both caps are
/// non-negative with the per-payment cap no larger than the period cap, the fee
/// is within 0 and 100 percent, and the sweep threshold is positive.
pub fn params_valid(
  interval: Int,
  per_payment_max: Int,
  period_max: Int,
  fee_bps: Int,
  sweep_min: Int,
) -> Bool {
  and {
    interval > 0,
    per_payment_max >= 0,
    period_max >= 0,
    per_payment_max <= period_max,
    fee_bps >= 0,
    fee_bps <= bps_denominator,
    sweep_min > 0,
  }
}

/// Validate one `Spend`: both validity bounds must be finite and lie in the
/// same `[start, end)` period, the merchant payment must fit the per-payment
/// cap, and the cumulative payment must fit the period cap. The fee output to
/// `fee_credential` is excluded from both caps, so the platform fee never eats
/// the budget the operator set. The current state is read from the wallet input
/// datum and the next state from the wallet output datum, so the transition is
/// enforced end-to-end by this script.
pub fn validate_withdraw(
  self: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
  own_hash: ScriptHash,
  asset_policy: PolicyId,
  asset_name: AssetName,
  per_payment_max: Int,
  period_max: Int,
  interval: Int,
  fee_bps: Int,
  sweep_min: Int,
  fee_credential: Credential,
) -> Bool {
  expect Finite(lower) = self.validity_range.lower_bound.bound_type
  expect Finite(upper) = self.validity_range.upper_bound.bound_type
  expect current: SpendingPeriodState = withdrawal.own_withdrawal_data_in(
    self,
    wallet,
    wallet_token_name,
    own_hash,
  )
  expect next: SpendingPeriodState = withdrawal.own_withdrawal_data(
    self,
    wallet,
    wallet_token_name,
    own_hash,
  )
  if params_valid(interval, per_payment_max, period_max, fee_bps, sweep_min) && fee_credential != wallet {
    let gross = asset_outflow(
      self,
      wallet,
      wallet_token_name,
      asset_policy,
      asset_name,
    )
    let fee_received = received_at(
      self.outputs,
      fee_credential,
      asset_policy,
      asset_name,
    )
    let payment = gross - fee_received
    let period = period_end(lower, interval)
    let same_period = if self.validity_range.upper_bound.is_inclusive {
      upper < period
    } else {
      upper <= period
    }
    let same_as_current = current.period == period
    let within_period = if same_as_current {
      current.acc_spend + payment <= period_max
    } else {
      payment <= period_max
    }
    let expected_acc = if same_as_current {
      current.acc_spend + payment
    } else {
      payment
    }
    let accrued = current.acc_fee + fee_due(payment, fee_bps)
    let sweep_due = accrued >= sweep_min
    let fee_move_ok = if sweep_due {
      fee_received == accrued
    } else {
      fee_received == 0
    }
    and {
      same_period,
      period > 0,
      period >= current.period,
      payment >= 0,
      payment <= per_payment_max,
      within_period,
      next.period == period,
      next.acc_spend == expected_acc,
      next.acc_fee == if sweep_due { 0 } else { accrued },
      fee_move_ok,
    }
  } else {
    False
  }
}

const bps_denominator = 10_000

/// Fee owed on `payment`: charged in basis points, rounded up so a nonzero rate
/// never rounds a real fee to zero.
fn fee_due(payment: Int, fee_bps: Int) -> Int {
  (payment * fee_bps + bps_denominator - 1) / bps_denominator
}

/// Sum of one asset across every output paid to `credential`.
fn received_at(
  outputs: List<Output>,
  credential: Credential,
  asset_policy: PolicyId,
  asset_name: AssetName,
) -> Int {
  list.foldl(
    outputs,
    0,
    fn(output, acc) {
      if output.address.payment_credential == credential {
        acc + quantity_of(output.value, asset_policy, asset_name)
      } else {
        acc
      }
    },
  )
}

/// The end of the `[start, end)` period containing `time`: the next multiple of
/// `interval` strictly greater than `time`.
fn period_end(time: Int, interval: Int) -> Int {
  (time / interval + 1) * interval
}

/// Net outflow of one asset across the NFT-bearing wallet inputs and outputs.
/// NFT-less outputs at the wallet credential are not wallet funds and are
/// ignored, matching the core's own accounting.
fn asset_outflow(
  self: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
  asset_policy: PolicyId,
  asset_name: AssetName,
) -> Int {
  let input = sum_at_credential(
    list.map(self.inputs, fn(input) { input.output }),
    wallet,
    wallet_token_name,
  )
  let output = sum_at_credential(self.outputs, wallet, wallet_token_name)
  quantity_of(input, asset_policy, asset_name) - quantity_of(
    output,
    asset_policy,
    asset_name,
  )
}

validator glasswing_policy(
  wallet: Credential,
  wallet_token_name: AssetName,
  asset_policy: PolicyId,
  asset_name: AssetName,
  per_payment_max: Int,
  period_max: Int,
  interval: Int,
  fee_bps: Int,
  sweep_min: Int,
  fee_credential: Credential,
) {
  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    withdrawal.reference_publish(
      certificate,
      self,
      wallet,
      wallet_token_name,
      withdrawal.Spender,
      fn(d) {
        params_valid(
          interval,
          per_payment_max,
          period_max,
          fee_bps,
          sweep_min,
        ) && initial_state_valid(d)
      },
    )
  }

  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    expect Script(own_hash) = account
    validate_withdraw(
      self,
      wallet,
      wallet_token_name,
      own_hash,
      asset_policy,
      asset_name,
      per_payment_max,
      period_max,
      interval,
      fee_bps,
      sweep_min,
      fee_credential,
    )
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------

const own_hash = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
const wallet_policy = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
const usdm_policy = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
const usdm_name = "USDM"
const wallet_token = "wallet"
const per_payment_max = 100
const period_max = 300
const interval_ms = 1_000
const fee_bps = 250
const sweep_min = 5
const fee_key_hash = #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd"
const fees_to = VerificationKey(fee_key_hash)

fn nft() -> Assets {
  assets.from_asset(wallet_policy, wallet_token, 1)
}

fn wallet_value(value: Assets) -> Assets {
  assets.merge(value, nft())
}

fn state(period: Int, acc_spend: Int) -> SpendingPeriodState {
  SpendingPeriodState { period, acc_spend, acc_fee: 0 }
}

fn state_with_fee(period: Int, acc_spend: Int, acc_fee: Int) -> SpendingPeriodState {
  SpendingPeriodState { period, acc_spend, acc_fee }
}

fn state_data(s: SpendingPeriodState) -> Data {
  let d: Data = s
  d
}

fn wallet_output(value: Assets, period_state: SpendingPeriodState) -> Output {
  Output {
    address: from_script(wallet_policy),
    value: wallet_value(value),
    datum: InlineDatum(
      WalletDatum {
        spenders: [Pair(own_hash, state_data(period_state))],
        depositors: [],
      },
    ),
    reference_script: None,
  }
}

fn wallet_input(value: Assets, period_state: SpendingPeriodState) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
      output_index: 0,
    },
    output: wallet_output(value, period_state),
  }
}

fn usdm(amount: Int) -> Assets {
  assets.from_asset(usdm_policy, usdm_name, amount)
}

fn withdraw_with(rate: Int, threshold: Int, account: Credential, tx: Transaction) -> Bool {
  glasswing_policy.withdraw(
    Script(wallet_policy),
    wallet_token,
    usdm_policy,
    usdm_name,
    per_payment_max,
    period_max,
    interval_ms,
    rate,
    threshold,
    fees_to,
    0,
    account,
    tx,
  )
}

fn withdraw(account: Credential, tx: Transaction) -> Bool {
  withdraw_with(0, sweep_min, account, tx)
}

fn fee_output(amount: Int) -> Output {
  Output {
    address: from_verification_key(fee_key_hash),
    value: usdm(amount),
    datum: NoDatum,
    reference_script: None,
  }
}

fn spend_tx(
  input_value: Assets,
  output_value: Assets,
  validity_range: interval.Interval,
  current: SpendingPeriodState,
  next: SpendingPeriodState,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [wallet_input(input_value, current)],
    outputs: [wallet_output(output_value, next)],
    validity_range,
  }
}

// --------------------------------------------------------------- publish

test publish_accepts_initial_zero_state() {
  glasswing_policy.publish(
    Script(wallet_policy),
    wallet_token,
    usdm_policy,
    usdm_name,
    per_payment_max,
    period_max,
    interval_ms,
    fee_bps,
    sweep_min,
    fees_to,
    0,
    RegisterCredential { credential: Script(own_hash), deposit: Never },
    Transaction {
      ..placeholder,
      outputs: [wallet_output(assets.zero, state(0, 0))],
    },
  )
}

test publish_rejects_nonzero_initial_state() fail {
  glasswing_policy.publish(
    Script(wallet_policy),
    wallet_token,
    usdm_policy,
    usdm_name,
    per_payment_max,
    period_max,
    interval_ms,
    fee_bps,
    sweep_min,
    fees_to,
    0,
    RegisterCredential { credential: Script(own_hash), deposit: Never },
    Transaction {
      ..placeholder,
      outputs: [wallet_output(assets.zero, state(0, 5))],
    },
  )
}

// --------------------------------------------------------------- withdraw

test same_period_under_both_caps() {
  let tx = spend_tx(
    usdm(100),
    usdm(60),
    interval.between(1500, 1999),
    state(2000, 30),
    state(2000, 70),
  )
  withdraw(Script(own_hash), tx)
}

test same_period_at_period_cap() {
  let tx = spend_tx(
    usdm(100),
    usdm(60),
    interval.between(1500, 1999),
    state(2000, 240),
    state(2000, 280),
  )
  withdraw(Script(own_hash), tx)
}

test over_payment_cap_rejected() fail {
  let tx = spend_tx(
    usdm(200),
    usdm(50),
    interval.between(1500, 1999),
    state(2000, 0),
    state(2000, 150),
  )
  withdraw(Script(own_hash), tx)
}

test over_period_cap_rejected() fail {
  let tx = spend_tx(
    usdm(100),
    usdm(60),
    interval.between(1500, 1999),
    state(2000, 250),
    state(2000, 310),
  )
  withdraw(Script(own_hash), tx)
}

test rollover_resets_accumulator() {
  let tx = spend_tx(
    usdm(100),
    usdm(60),
    interval.between(2500, 2999),
    state(2000, 290),
    state(3000, 40),
  )
  withdraw(Script(own_hash), tx)
}

test rollover_keeps_old_period_rejected() fail {
  let tx = spend_tx(
    usdm(100),
    usdm(60),
    interval.between(2500, 2999),
    state(2000, 30),
    state(2000, 70),
  )
  withdraw(Script(own_hash), tx)
}

test wrong_next_accumulator_rejected() fail {
  let tx = spend_tx(
    usdm(100),
    usdm(60),
    interval.between(1500, 1999),
    state(2000, 30),
    state(2000, 71),
  )
  withdraw(Script(own_hash), tx)
}

test historical_period_rejected() fail {
  let tx = spend_tx(
    usdm(100),
    usdm(60),
    interval.between(500, 999),
    state(2000, 0),
    state(1000, 40),
  )
  withdraw(Script(own_hash), tx)
}

test validity_spanning_periods_rejected() fail {
  let tx = spend_tx(
    usdm(100),
    usdm(60),
    interval.between(1500, 2500),
    state(2000, 30),
    state(3000, 40),
  )
  withdraw(Script(own_hash), tx)
}

test other_assets_do_not_count() {
  let input = assets.merge(usdm(100), assets.from_lovelace(5_000_000))
  let output = assets.merge(usdm(60), assets.from_lovelace(3_000_000))
  let tx = spend_tx(
    input,
    output,
    interval.between(1500, 1999),
    state(2000, 30),
    state(2000, 70),
  )
  withdraw(Script(own_hash), tx)
}

test negative_outflow_rejected() fail {
  let tx = spend_tx(
    usdm(60),
    usdm(100),
    interval.between(1500, 1999),
    state(2000, 30),
    state(2000, 0),
  )
  withdraw(Script(own_hash), tx)
}

test zero_outflow_allowed() {
  let tx = spend_tx(
    usdm(100),
    usdm(100),
    interval.between(1500, 1999),
    state(2000, 30),
    state(2000, 30),
  )
  withdraw(Script(own_hash), tx)
}

// -------------------------------------------------------------------- fees

fn spend_tx_with_fees(
  input_value: Assets,
  output_value: Assets,
  fee_amounts: List<Int>,
  validity_range: interval.Interval,
  current: SpendingPeriodState,
  next: SpendingPeriodState,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [wallet_input(input_value, current)],
    outputs: list.concat(
      [wallet_output(output_value, next)],
      list.map(fee_amounts, fee_output),
    ),
    validity_range,
  }
}

fn fee_withdraw(tx: Transaction) -> Bool {
  withdraw_with(fee_bps, sweep_min, Script(own_hash), tx)
}

test fee_accrues_below_threshold() {
  let tx = spend_tx_with_fees(
    usdm(100),
    usdm(60),
    [],
    interval.between(1500, 1999),
    state_with_fee(2000, 0, 0),
    state_with_fee(2000, 40, 1),
  )
  fee_withdraw(tx)
}

test fee_does_not_count_against_the_caps() {
  let tx = spend_tx_with_fees(
    usdm(120),
    usdm(20),
    [],
    interval.between(1500, 1999),
    state_with_fee(2000, 200, 0),
    state_with_fee(2000, 300, 3),
  )
  fee_withdraw(tx)
}

test sweep_required_at_threshold() {
  let tx = spend_tx_with_fees(
    usdm(100),
    usdm(60),
    [5],
    interval.between(1500, 1999),
    state_with_fee(2000, 0, 4),
    state_with_fee(2000, 35, 0),
  )
  fee_withdraw(tx)
}

test sweep_below_threshold_rejected() fail {
  let tx = spend_tx_with_fees(
    usdm(100),
    usdm(60),
    [2],
    interval.between(1500, 1999),
    state_with_fee(2000, 0, 1),
    state_with_fee(2000, 40, 0),
  )
  fee_withdraw(tx)
}

test missing_sweep_rejected() fail {
  let tx = spend_tx_with_fees(
    usdm(100),
    usdm(60),
    [],
    interval.between(1500, 1999),
    state_with_fee(2000, 0, 4),
    state_with_fee(2000, 40, 5),
  )
  fee_withdraw(tx)
}

test partial_sweep_rejected() fail {
  let tx = spend_tx_with_fees(
    usdm(100),
    usdm(60),
    [4],
    interval.between(1500, 1999),
    state_with_fee(2000, 0, 4),
    state_with_fee(2000, 40, 0),
  )
  fee_withdraw(tx)
}

test over_sweep_rejected() fail {
  let tx = spend_tx_with_fees(
    usdm(100),
    usdm(60),
    [6],
    interval.between(1500, 1999),
    state_with_fee(2000, 0, 4),
    state_with_fee(2000, 40, 0),
  )
  fee_withdraw(tx)
}

test payment_to_another_credential_is_not_a_fee() fail {
  let other = Output {
    address: from_verification_key(#"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"),
    value: usdm(5),
    datum: NoDatum,
    reference_script: None,
  }
  let tx = spend_tx(
    usdm(100),
    usdm(60),
    interval.between(1500, 1999),
    state_with_fee(2000, 0, 4),
    state_with_fee(2000, 40, 0),
  )
  fee_withdraw(Transaction { ..tx, outputs: list.concat(tx.outputs, [other]) })
}

test zero_rate_accrues_nothing() {
  let tx = spend_tx_with_fees(
    usdm(100),
    usdm(60),
    [],
    interval.between(1500, 1999),
    state_with_fee(2000, 0, 0),
    state_with_fee(2000, 40, 0),
  )
  withdraw(Script(own_hash), tx)
}

test fee_on_zero_payment_is_zero() {
  let tx = spend_tx_with_fees(
    usdm(100),
    usdm(100),
    [],
    interval.between(1500, 1999),
    state_with_fee(2000, 0, 0),
    state_with_fee(2000, 0, 0),
  )
  fee_withdraw(tx)
}

test fee_credential_must_differ_from_wallet() fail {
  glasswing_policy.withdraw(
    Script(wallet_policy),
    wallet_token,
    usdm_policy,
    usdm_name,
    per_payment_max,
    period_max,
    interval_ms,
    fee_bps,
    sweep_min,
    Script(wallet_policy),
    0,
    Script(own_hash),
    spend_tx(
      usdm(100),
      usdm(60),
      interval.between(1500, 1999),
      state(2000, 0),
      state(2000, 40),
    ),
  )
}

test rate_above_one_hundred_percent_rejected() fail {
  let tx = spend_tx(
    usdm(100),
    usdm(60),
    interval.between(1500, 1999),
    state(2000, 0),
    state(2000, 40),
  )
  withdraw_with(10_001, sweep_min, Script(own_hash), tx)
}

test zero_sweep_threshold_rejected() fail {
  let tx = spend_tx(
    usdm(100),
    usdm(60),
    interval.between(1500, 1999),
    state(2000, 0),
    state(2000, 40),
  )
  withdraw_with(fee_bps, 0, Script(own_hash), tx)
}
