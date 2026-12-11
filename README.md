# Glasswing

A spending account for AI agents on Cardano.

You put money in. You set the rules: how much a single payment can be, how much
can leave in a day, and who is allowed to be paid. Your agent gets a key and
buys what it needs on its own. The ledger enforces the rules. Not your server,
not a log file, not a promise in a policy document. The script, on chain, on
every single payment.

Agents already pay for things: a data feed, an API call, a report. The usual
answer is a hot key with a balance and trust that the software behaves. One
bug, one prompt injection, one leaked key, and the balance is gone. Glasswing
makes the balance boring. The agent can spend, but only inside limits you set
once, and every payment is checked against them before it can exist.

It is built for [x402](https://x402.org), the HTTP 402 payment flow, on Cardano.
The agent hits a paid endpoint, gets a 402 with a price, pays from the vault, and
the merchant serves the resource. The whole loop runs in about two seconds.

## What you get

- **A hard cap per payment.** A payment over the limit does not exist. The
  transaction fails to build, because the ledger will not accept it.
- **A daily budget.** 10 USDM a day is 10 USDM a day, counted by the script, not
  by your backend.
- **A merchant allowlist.** The vault can only pay addresses you approved. A
  compromised agent cannot send funds to an attacker.
- **Revoke in one transaction.** Closing the vault moves the money back to your
  treasury immediately. It is not a pause, not a pending request, not an admin
  screen with a spinner.
- **One place to look.** Every payment, settled or rejected, with the reason and
  the transaction hash.
- **No custody handoff.** Funds sit in a script you control, not in a platform
  account.

## Why it is built this way

**The rules live where the money lives.** Anything enforced in your application
can be bypassed by whoever compromises your application. The spend limits here
are checked by a Plutus script against the actual transaction, so the only way
to exceed them is to change the script parameters, which requires the admin key
and produces a different vault address.

**The agent should not hold the treasury key.** It holds a key that can only
spend through the policy. It cannot withdraw, cannot raise its own limits, and
cannot change its permissions. Those are admin actions.

**Revoking should mean revoked.** A pause button that you might forget to press
is worse than no button. Close is instant, final, and returns the funds.

**Limits should not slip.** The daily window is anchored to fixed boundaries, so
spending late in a period cannot push the reset forward and hand out a second
budget.

## Run it

Prerequisites: Node (built and tested on v26), [Aiken](https://aiken-lang.org)
for the on chain build, [just](https://github.com/casey/just), and Yaci DevKit
for the local chain.

```bash
# once, if you do not have the devkit
npm install -g @bloxbean/yaci-devkit

# terminal 1: a throwaway local Cardano chain
yaci-devkit up --enable-yaci-store

# terminal 2
node devnet/scripts/set-env.mjs          # points the project at that chain
cd off-chain
npm install
# no phrase handy? this prints a valid throwaway one
node -e "const {MeshWallet}=require('@meshsdk/core');console.log(MeshWallet.brew().join(' '))"
cp .env.example .env.local               # set MNEMONIC to that phrase
npm run control
```

`npm run control` prints the funded vault address and then serves the API on
`http://127.0.0.1:4000`. Each boot deploys a fresh vault with 20 USDM and mints
the demo asset, so you always start clean.

Build and test, from the repo root:

```bash
just build      # on chain first, then off chain
just test       # Aiken checks, TypeScript tests, devnet integration
```

## The technical part

### Architecture

```
                     ┌──────────────────────────────┐
   agent key ───────▶│  ContractsLibrary smart      │
                     │  wallet (script)             │
                     │                              │
                     │  spenders:                   │
                     │   glasswing_policy   (ours)  │
                     │   full_recipient_allow_list  │
                     │   fee_cap                    │
                     └──────────────┬───────────────┘
                                    │ USDM
                                    ▼
   402 challenge  ───────▶  merchant (x402 server)
        ▲                        │
        │  signed payment        │ verifies, submits, waits
        └────────────────────────┘
```

A vault is a ContractsLibrary smart wallet with three spenders wired into its
datum. The wallet token is an NFT that travels with the vault, so the script
address cannot be spoofed with a lookalike UTxO. Settings hold the member set and
the admin authority, with a one of one threshold in the demo build.

### The policy validator

`on-chain/validators/glasswing_policy.ak` is a delegated withdraw zero script.
It runs whenever a spend from the wallet lists it as a spender, and it fails the
transaction unless every condition holds:

- The transaction validity bounds are both finite and fall inside one period.
  No open ended ranges, no ranges that straddle a reset.
- The period is the next multiple of `interval` strictly after the lower bound,
  so windows are fixed buckets in POSIX milliseconds. They never drift.
- Outflow of the counted asset is non negative and within `per_payment_max`.
- Cumulative outflow for the period is within `period_max`, and the new
  accumulator written into the wallet datum equals exactly the previous value
  plus this spend, or this spend alone after a rollover.
- The period only moves forward, and the recorded period is not in the past.

State lives in the wallet datum under this script's hash as
`SpendingPeriodState { period, acc_spend }`, the same shape ContractsLibrary uses
for its lovelace period limit. The policy counts one asset and ignores the rest
on purpose, then composes with two stock spenders: `full_recipient_allow_list`
bounds who can be paid, `fee_cap` bounds the transaction fee. Small scripts that
each do one thing, all of them enforced at once.

Outflow is measured across only the NFT bearing inputs and outputs at the wallet
credential, so dust sent to the address without the token cannot be counted as
income to reset a budget.

### Why we do not use a stock x402 facilitator

The usual x402 flow is: the merchant issues a 402, the client hands a signed
payment to a facilitator, the facilitator settles it and reports success. That
works when the payment is a plain transfer. It does not work here.

An x402 facilitator submits the payment transaction itself, and a settlement
transaction that satisfies our wallet has to mint and reference scripts, satisfy
three withdraw zero checks, write a specific datum, and carry the right
certificates. A facilitator that only sees a signed transfer fails closed on all
of it. Rather than fake the flow or weaken the policy, the demo self facilitates:
the merchant verifies the payment structurally, broadcasts the transaction,
waits for inclusion in a block, and only then serves the resource.

That is a real design point, not a shortcut. It means the merchant is the party
that confirms settlement, which is the same party getting paid, so the trust
assumption is the same as handing over cash. The agent cannot fake inclusion
because the payment is a real transaction on a real chain, and the policy is
still what decides whether it exists.

### The payment path, in order

1. Agent requests `GET /premium/report` from a merchant.
2. Merchant replies 402 with price, asset unit, pay to address, and a nonce.
3. Agent reads the vault UTxO, builds the spend through the wallet, and signs
   with the agent key.
4. Merchant verifies the transaction matches the challenge, submits it, and waits
   for the vault output to change.
5. Merchant replays the receipt in a `PAYMENT-RESPONSE` header and serves the
   resource.

The agent never sees the resource before settlement, and the merchant never
trusts an unconfirmed payment.

### The control API

`off-chain/src/control` runs the demo end to end: it funds a wallet, deploys the
vault, starts four merchants on ports 4021 to 4024, and serves a small JSON API
on port 4000 for the frontend. The contract is `spec/api.md`, and the endpoints
are:

- `GET /api/health`
- `GET /api/vault`
- `GET /api/payments?limit=20`
- `POST /api/demo/purchase` with `{ "merchant": "premium-feed" }`
- `POST /api/demo/over-cap`
- `POST /api/vault/revoke`

Merchants `premium-feed` and `market-data` are on the allowlist. `unlisted-feed`
is a valid merchant that is not, and `over-cap` prices at 4 USDM against a 2 USDM
cap. The two rejection endpoints exist so the policy can be demonstrated in one
click instead of argued about.

### What has been verified

- `just build`: 7 validators, no Aiken warnings.
- `just test`: Aiken checks including 19 on the policy, off chain TypeScript
  tests, and the devnet integration test.
- Live on a local devnet through the control API: a 1.5 USDM purchase settled in
  about 2.3 seconds, a second 1.0 USDM purchase settled, a 4.0 USDM purchase was
  rejected by the policy with `per_payment_cap`, an unlisted merchant was rejected
  with `merchant_not_allowed`, revoke closed the vault, and the next purchase
  returned 409 `vault_frozen`.
- `npm run e2e:x402` exercises the raw 402, sign, submit, serve loop without the
  API in front of it.

Rejections are script evaluation failures, not broadcast failures. The
transaction is built, the ledger is asked, and the answer is no. That is the
point.

### What is not done yet

- The demo runs on a local devnet only. Preprod needs a funded wallet, the real
  USDM policy id and asset name, and a deployed vault. The runtime mints a test
  asset today.
- The payment log is in memory and a restart deploys a new vault. There is no
  indexer, no persistence, and no history across restarts.
- There is no auth on the control API and CORS is open. It is a localhost demo
  server, not a hosted service.
- One vault per process, shared by every client of that process.
- No refunds, no escrow, no dispute path. The merchant is paid on inclusion.

## Repository layout

```
on-chain/validators/glasswing_policy.ak   the spending policy
off-chain/src/glasswing/                  vault creation and payments
off-chain/src/x402/                       agent, merchant, wire format
off-chain/src/control/                    demo runtime and HTTP API
spec/api.md                               frontend contract
blueprint/plutus.json                     CIP 57 blueprint
```

## Team

Built by Maxx.

## License

No license has been chosen yet. Add one before anyone outside the team builds
on this.
