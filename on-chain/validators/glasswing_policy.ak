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

use aiken/collection/list
use aiken/crypto.{ScriptHash}
use aiken/interval
use aiken/interval.{Finite}
use cardano/address.{Credential, Script, from_script}
use cardano/assets
use cardano/assets.{AssetName, Assets, PolicyId, quantity_of}
use cardano/certificate.{Certificate, RegisterCredential}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/smart_wallet/checks.{sum_at_credential}
use contracts_library/smart_wallet/types.{WalletDatum}
use contracts_library/smart_wallet/withdrawal

/// Mutable state: `period` is the end (POSIX ms) of the charged period, a fixed
/// multiple of the script's `interval`; `0` means no period has started yet.
/// `acc_spend` is the asset amount spent so far in that period.
pub type SpendingPeriodState {
  period: Int,
  acc_spend: Int,
}

/// The initial state a wallet must store when adding this script.
pub fn initial_state_valid(data: Data) -> Bool {
  expect state: SpendingPeriodState = data
  and {
    state.period == 0,
    state.acc_spend == 0,
  }
}

/// Parameters are usable when the period length is positive and both caps are
/// non-negative, with the per-payment cap no larger than the period cap.
pub fn params_valid(
  interval: Int,
  per_payment_max: Int,
  period_max: Int,
) -> Bool {
  interval > 0 && per_payment_max >= 0 && period_max >= 0 && per_payment_max <= period_max
}

/// Validate one `Spend`: both validity bounds must be finite and lie in the
/// same `[start, end)` period, the outflow must fit the per-payment cap, and
/// the cumulative outflow must fit the period cap. The current state is read
/// from the wallet input datum and the next state from the wallet output datum,
/// so the transition is enforced end-to-end by this script.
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
  if params_valid(interval, per_payment_max, period_max) {
    let tx_spend = asset_outflow(
      self,
      wallet,
      wallet_token_name,
      asset_policy,
      asset_name,
    )
    let period = period_end(lower, interval)
    let same_period = if self.validity_range.upper_bound.is_inclusive {
      upper < period
    } else {
      upper <= period
    }
    let same_as_current = current.period == period
    let within_period = if same_as_current {
      current.acc_spend + tx_spend <= period_max
    } else {
      tx_spend <= period_max
    }
    let expected_acc = if same_as_current {
      current.acc_spend + tx_spend
    } else {
      tx_spend
    }
    and {
      same_period,
      period > 0,
      period >= current.period,
      tx_spend >= 0,
      tx_spend <= per_payment_max,
      within_period,
      next.period == period,
      next.acc_spend == expected_acc,
    }
  } else {
    False
  }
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
) {
  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    withdrawal.reference_publish(
      certificate,
      self,
      wallet,
      wallet_token_name,
      withdrawal.Spender,
      fn(d) {
        params_valid(interval, per_payment_max, period_max) && initial_state_valid(
          d,
        )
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

fn nft() -> Assets {
  assets.from_asset(wallet_policy, wallet_token, 1)
}

fn wallet_value(value: Assets) -> Assets {
  assets.merge(value, nft())
}

fn state(period: Int, acc_spend: Int) -> SpendingPeriodState {
  SpendingPeriodState { period, acc_spend }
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

fn withdraw(account: Credential, tx: Transaction) -> Bool {
  glasswing_policy.withdraw(
    Script(wallet_policy),
    wallet_token,
    usdm_policy,
    usdm_name,
    per_payment_max,
    period_max,
    interval_ms,
    0,
    account,
    tx,
  )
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
