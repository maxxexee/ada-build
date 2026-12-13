# Control API contract

Base URL `http://127.0.0.1:4000`. All calls are JSON.

This is v2. It replaces the single-vault demo contract; the v1 screens do not
apply.

## What changed from v1

- There is no single demo vault. A user creates a vault with their own wallet as
  admin, on preprod.
- The server never holds a key that can move money. It builds unsigned
  transactions, the browser signs them, the server broadcasts them.
- Every vault is addressed in the URL. The UI opens a vault by address.
- `/api/demo/*` is gone. Agent spending is a two step build and sign, because the
  agent key lives in the browser.
- Amounts are decimal strings in human units with 6 decimals (`"2.000000"`).
  Atomic units are used only where x402 defines them.

## Actors

| Actor | Key | Can |
| --- | --- | --- |
| Admin | the user's wallet (Lace, Eternl, etc.) | create the vault, fund it, close it |
| Agent | a key generated in the browser, phrase shown once | pay merchants, only within policy |
| Merchant | any x402 endpoint | receive payments, serve resources |

The admin key is the wallet's admin and can only close. The agent key is the
wallet's single member, so it can spend, but only through the three spender
scripts in the vault datum. A compromised agent key cannot withdraw, raise
limits, add spenders, or close.

The agent's own address is always allowed as a recipient. The allowlist script
sees the fee payer's change output, and the agent pays the fees, so a vault that
did not allow the agent could not spend at all. The UI should show the user's
merchant allowlist only; the agent entry is an implementation detail.

## Create flow

Two transactions, signed in sequence by the admin wallet. The client asks once;
the answer carries every transaction the vault needs. Each is unsigned CBOR; the
client signs it and posts it to `/api/tx/submit`. Expect 10 to 60 seconds per
transaction on preprod.

```
POST /api/vaults/draft      pick seeds, validate config, return draft
POST /api/vaults/seeds      split three pure ADA UTxOs: two seeds and the collateral
POST /api/vaults/create     build both create transactions, return the vault address
```

`POST /api/vaults/create` answers
`{ draft, txs: [{ cbor, hash }], address }` with two entries: the settings
script, then the vault NFT with its three spenders already installed and the
deposit in the same UTxO. It returns `txs: []` when the vault is already on
chain, so a retry after a lost response is safe.

The single step routes below still exist for the devnet harness and as a
fallback. They are not what the dashboard calls.

```
POST /api/vaults/create/settings     launch the settings script
POST /api/vaults/create/wallet       mint the vault NFT, return its address
POST /api/vaults/create/permissions  install the three spenders, publish reference scripts
POST /api/vaults/create/fund         deposit ADA and USDM, send the agent its fee ADA
```

### POST /api/vaults/draft

```json
{
  "adminAddress": "addr_test1vq…",
  "agentAddress": "addr_test1vq…",
  "config": {
    "perPaymentUsdm": "2.000000",
    "dailyUsdm": "10.000000",
    "windowHours": 24,
    "allowlist": [{ "address": "addr_test1vq…", "name": "Premium Feed" }]
  },
  "depositUsdm": "20.000000"
}
```

Returns `{ "draft": "<base64url>" }`. The draft holds no secrets; round-trip it
opaque on every later create call.

A vault uses two seeds, and each seed is a UTxO that holds only ADA. The create
also puts up a third ADA-only UTxO as collateral, because a seed is spent and a
spent input cannot be collateral. A wallet that does not have three of at least
5 ADA gets `400 insufficient_seeds` with the count it does have. The client then
calls `/api/vaults/seeds` with `{ "adminAddress": "addr_test1…" }`, signs the
returned transaction, and posts it to `/api/tx/submit` before it asks for a
draft again.

Validation, all `400 invalid_request`:

- `adminAddress` and `agentAddress` must be distinct testnet payment addresses.
- The admin wallet needs at least 60 ADA in total, and three pure ADA UTxOs of
  at least 5 ADA: two seeds and the collateral.
- `perPaymentUsdm` must be greater than zero and no larger than `dailyUsdm`.
- `windowHours` must be an integer from 1 to 720.
- `allowlist` must contain 1 to 20 distinct addresses.
- `depositUsdm` is optional, defaults to `"20.000000"`.

The asset is server configured (`USDM_POLICY_ID`, `USDM_ASSET_NAME`), not a
client choice.

### The four create steps

Each takes `{ "draft": "<base64url>" }` and returns:

```json
{
  "draft": "<base64url>",
  "tx": {
    "cbor": "84a4…",
    "hash": "9f2c…",
    "purpose": "settings",
    "summary": "Launch the settings script"
  }
}
```

A step can be built as soon as the one before it is built, without waiting for
its block: the server keeps the builds it made and hands them to the next build
as the transactions it must not re-spend. That state lives in the server process,
so after a restart a step falls back to reading the chain and answers
`409 previous_step_unconfirmed` until the earlier transaction is indexed. If the
draft's seed was spent, the response is `409 stale_draft`; request a new draft.

Step order and what each does:

1. `settings` launches a settings script seeded by an admin UTxO. Its datum lists
   the agent key hash as the single member with threshold 1.
2. `wallet` mints the vault NFT with an empty datum. The wallet step may return
   an updated draft because a spent wallet seed is replaced, so always take the
   returned draft. The response also carries the address:
   ```json
   { "draft": "…", "tx": { … }, "address": "addr_test1wq…" }
   ```
3. `permissions` writes the datum with three spenders (`glasswing_policy`,
   `full_recipient_allow_list`, `fee_cap`), registers their reference scripts,
   and tops the vault up to meet min ADA.
4. `fund` moves 30 ADA and `depositUsdm` from the admin wallet into the vault,
   and sends 5 ADA to the agent address so the agent can pay transaction fees.

### POST /api/tx/submit

```json
{ "cbor": "84a4…", "address": "addr_test1vq…" }
```

`address` is optional and is the signer's own address. When supplied, inclusion
is confirmed by watching that address for the transaction's output; otherwise the
transaction endpoint is polled. Confirmation waits up to 90 seconds.

`witnesses` is optional and holds signed witness sets. CIP-30 `signTx` returns a
witness set, and wallets disagree on the shape: some return it bare, others return
the whole signed transaction. A client that got a bare witness set sends the
unsigned transaction in `cbor` plus the set in `witnesses`, and the server merges
them before it submits.

`"wait": false` returns as soon as the node accepts the bytes, with
`"confirmed": false`. The wizard sends that, then confirms through
`/api/tx/status`; because each step spends the one before it, the last landing is
proof that all four did. Do not hold a request open for a block: a proxy in front
of the API cuts a slow request, and the client sees a failure for a transaction
that already landed.

```json
{ "txHash": "9f2c…", "confirmed": true }
```

### POST /api/tx/status

```json
{ "txHash": "9f2c…", "address": "addr_test1vq…" }
```

One read of one broadcast transaction: `{ "txHash": "…", "confirmed":
true|false }`. The client polls it every few seconds. `400 invalid_request` if
`txHash` is not 64 hex characters.

Errors: `400 invalid_request` (unparseable), `502 chain_rejected` (the ledger
refused it, including policy rejections), `504 settlement_timeout` (only on
`wait: true`: broadcast but no inclusion in 90 seconds).

Statement about spending: because Mesh evaluates the scripts while building, a
payment the policy refuses never produces a transaction at all. The UI must say
"rejected by the policy script", not "transaction failed".

## Reading a vault

### GET /api/vaults/:address

```ts
type VaultView = {
  address: string;
  network: "devnet" | "preprod" | "preview" | "mainnet";
  status: "active" | "frozen";
  nftUnit: string;
  explorerUrl: string | null;
  admin: { keyHash: string } | null;
  agent: { keyHash: string } | null;
  policy: {
    perPaymentUsdm: string;
    dailyUsdm: string;
    windowHours: number;
    allowlist: { name: string; address: string }[];
    settlementFee: { bps: number; feeAddress: string; sweepMinUsdm: string } | null; // null for pre-fee vaults
  } | null;                      // null for vaults not created through this instance
  balance: { usdm: string; ada: string };
  spend: {
    windowStart: string;         // ISO
    windowEnd: string;           // ISO
    spentUsdm: string;
    remainingUsdm: string;
    accruedFeeUsdm: string | null; // fee held since the last sweep, null before the fee
    sweepAtUsdm: string | null;  // accrued amount that triggers a sweep
  } | null;                      // null for foreign vaults, whose window is unknown
  capabilities: { spend: boolean; revoke: boolean; configure: boolean };
};
```

`balance` and `spend` are read from chain every call. `policy` and the key hashes
are recorded at creation and cannot be recovered from the chain, because the
caps are compiled into the script parameters. A foreign vault shows its balance
and script hashes but no caps and no window; `capabilities` turns spending and
closing off. A vault this instance created before the settlement fee existed is
in the same read-only state: its stored draft has no fee terms, so this build
cannot derive its script, and `settlementFee`, `accruedFeeUsdm` and `sweepAtUsdm`
are `null`.

A vault created here whose NFT is gone is `frozen` with zero balances, so the
page survives a revoke. An address this instance never saw and that holds no NFT
is `404 vault_not_found`.

### GET /api/vaults?admin=<address>

The vaults this instance created for that admin wallet. A missing or unknown
`admin` returns an empty list, so one browser cannot enumerate every vault on
the instance. The dashboard always sends the connected wallet address.

```json
{ "vaults": [{ "address": "addr_test1wq…", "createdAt": "…", "adminAddress": "addr_test1vq…" }] }
```

### GET /api/vaults/:address/payments?limit=20

```ts
type PaymentRow = {
  id: string;
  createdAt: string;             // ISO
  direction: "out" | "in";
  merchantName: string | null;
  counterparty: string;
  amountUsdm: string;
  status: "settled";
  reason: null;
  txHash: string;
  explorerUrl: string | null;
};
```

Newest first, `limit` from 1 to 100. Rows are the net movement of the counted
asset per transaction at the vault address, read through the Blockfrost-compatible
REST API, so they survive a restart. A deposit is an `in` row, a payment and a
close are `out` rows. `merchantName` is filled from the allowlist names recorded
at creation. A swept settlement fee is not a row: the merchant amount is what
was paid to the payee, not what left the vault. `502 chain_unavailable` if the
provider cannot be read.

## Agent spending

The agent key stays in the browser. The server builds, the browser signs, the
merchant settles.

```
browser  GET merchantUrl                      -> 402 + PAYMENT-REQUIRED
browser  POST /api/vaults/:address/spend      -> unsigned cbor + nonce
browser  sign with the agent key
browser  GET merchantUrl + PAYMENT-SIGNATURE  -> resource
```

### POST /api/vaults/:address/spend

```json
{
  "merchantUrl": "http://127.0.0.1:4021/premium/report",
  "requirement": { … }
}
```

`requirement` is the `accepts[0]` object from the merchant's challenge. The
server re-checks it and returns:

```json
{
  "tx": { "cbor": "84a4…", "hash": "9f2c…" },
  "nonce": "aa11…#0",
  "payment": { "amountUsdm": "1.500000", "asset": "…", "payTo": "addr_test1vq…" },
  "policy": { "perPaymentUsdm": "2.000000", "remainingTodayUsdm": "8.500000" },
  "fee": { "bps": 25, "chargedUsdm": "0.003750", "sweptUsdm": "0.003750" }
}
```

`fee.chargedUsdm` is the fee this payment adds to the accrued total and
`fee.sweptUsdm` is the amount the same transaction moves to the fee address
(zero until the accrued total reaches the vault's sweep threshold).

`422` before building anything:

- `per_payment_cap`, `daily_cap`, `insufficient_balance`
- `merchant_not_allowed` (payee not on the allowlist)
- `asset_not_supported` (the requirement prices a different asset)
- `policy_rejected` (the script refused a build the pre-checks allowed)

`400 invalid_request` for a malformed requirement or one for another network.
`404 vault_not_found` if this instance did not create the vault (it has no policy
parameters to build with). `409 vault_frozen` if it was closed, `409 retry_later`
within 120 seconds of a window boundary, `502 chain_unavailable` if the settings
UTxO cannot be read.

The client then signs `tx.cbor` with the agent key and sends the merchant a
`PAYMENT-SIGNATURE` header containing the x402 payload:

```json
{
  "x402Version": 2,
  "resource": { "url": "…", "description": "…", "mimeType": "application/json" },
  "accepted": { … },
  "payload": { "transaction": "base64 cbor", "nonce": "aa11…#0" }
}
```

The merchant submits the transaction, waits for inclusion, and returns the
resource with a `PAYMENT-RESPONSE` header.

## Closing a vault

### POST /api/vaults/:address/revoke

Body is optional: `{ "adminAddress": "addr_test1vq…" }`. When supplied and it is
not the vault admin, the response is `409 not_admin`. Returns the same unsigned
envelope:

```json
{ "tx": { "cbor": "84a4…", "hash": "9f2c…" } }
```

The admin wallet signs and posts to `/api/tx/submit`. The transaction burns the
vault NFT, returns the remaining ADA and USDM to the admin, and deregisters the
spender scripts. `409 vault_frozen` if already closed.

## Errors

Non-2xx bodies are `{ "error": "machine_code", "message": "human text" }`.

- `400 invalid_request`
- `429 rate_limited` (more than 120 requests a minute from one client address;
  the `Retry-After` header says when the window resets)
- `404 vault_not_found`
- `409 vault_frozen` / `not_admin` / `previous_step_unconfirmed` / `stale_draft`
  / `asset_mismatch` / `retry_later` / `vault_predates_fee` (a draft stored
  before the settlement fee existed; create a new vault) / `fee_terms_mismatch`
  (the draft's fee terms differ from this instance's; request a new draft) /
  `fee_address_allowlisted` (a merchant is the fee address while a fee is
  charged; remove it from the allowlist)
- `422 per_payment_cap` / `daily_cap` / `insufficient_balance`
  / `merchant_not_allowed` / `asset_not_supported` / `policy_rejected`
- `502 chain_rejected` / `chain_unavailable`
- `504 settlement_timeout`
- `500 internal_error`

## Network and provider

`GET /api/health` returns:

```json
{
  "ok": true,
  "network": "preprod",
  "provider": "blockfrost",
  "asset": { "policy": "…", "name": "USDM", "unit": "…" },
  "vaultCount": 3,
  "fee": { "bps": 25, "feeAddress": "addr_test1vq…", "sweepMinUsdm": "2.000000" }
}
```

`fee` describes what this instance charges on vaults it creates. `bps` is basis
points (25 is 0.25 percent); `feeAddress` is the collecting address; `sweepMinUsdm`
is the accrued amount that triggers a sweep. `bps` is 0 when the fee is off.

`provider` is `blockfrost` for a hosted project id, `devnet` for a local chain,
and `blockfrost-compatible` for a custom endpoint. The frontend reads `network`
to label the environment and disables wallet connect when the instance cannot
reach a chain.

Configuration is entirely by env:

- `BLOCKFROST_API_KEY`: a preprod project id (or `DEMETER_API_KEY` for a Demeter
  endpoint, or `INDEXER_URL` for a local devnet).
- `CARDANO_NETWORK`: `preview`, `preprod` or `mainnet` (default `preprod`).
- `USDM_POLICY_ID`, `USDM_ASSET_NAME`, optional `USDM_LABEL`.
- `PORT` (default 4000).
- `GLASSWING_FEE_ADDRESS`: collector of the settlement fee. Unset means no fee.
- `GLASSWING_FEE_BPS`: rate in basis points, integer 0 to 10000, default 25 when
  a fee address is set. A nonzero rate without an address is an error.
- `GLASSWING_SWEEP_MIN`: accrued USDM amount that triggers a sweep, default 2.

## Frontend checklist

- Wallet connect with network id 0, and a visible network label.
- Create wizard with four signing steps, progress per step, retry on
  `previous_step_unconfirmed`, and a "save this phrase" screen for the agent key.
- Vault page by address: caps, balance, spend state, activity, spend and revoke
  gated by `capabilities`.
- Agent run: fetch the 402, show the price, build, sign, call the merchant, show
  the resource or the rejection reason in the user's words.
- Every rejection shows the policy reason as the reason, not a generic failure.
- The agent key needs the 5 ADA sent by the fund step to pay fees. Do not prompt
  the user to fund the agent separately.

## Fixtures

Use these until a vault exists on preprod.

```json
{
  "address": "addr_test1wqje73vqgyhg56egj4wsm0pkfehr8500pj50jsf8fj5nluc5584lh",
  "network": "preprod",
  "status": "active",
  "nftUnit": "aa11…474c41535357494e47",
  "explorerUrl": "https://preprod.cardanoscan.io/address/addr_test1wq…",
  "admin": { "keyHash": "cc33…" },
  "agent": { "keyHash": "bb22…" },
  "policy": {
    "perPaymentUsdm": "2.000000",
    "dailyUsdm": "10.000000",
    "windowHours": 24,
    "allowlist": [{ "name": "Premium Feed", "address": "addr_test1vq…" }]
  },
  "balance": { "usdm": "20.000000", "ada": "31.500000" },
  "spend": {
    "windowStart": "2026-12-11T00:00:00.000Z",
    "windowEnd": "2026-12-12T00:00:00.000Z",
    "spentUsdm": "2.500000",
    "remainingUsdm": "7.500000"
  },
  "capabilities": { "spend": true, "revoke": true, "configure": false }
}
```

```json
{
  "payments": [
    {
      "id": "f3a1",
      "createdAt": "2026-12-11T14:02:11.000Z",
      "direction": "out",
      "merchantName": "Premium Feed",
      "counterparty": "addr_test1vq…",
      "amountUsdm": "1.500000",
      "status": "settled",
      "reason": null,
      "txHash": "9f2c…",
      "explorerUrl": "https://preprod.cardanoscan.io/transaction/9f2c…"
    }
  ]
}
```
