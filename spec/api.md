# Control API contract

The frontend depends on this file only. Base URL `http://localhost:4000`.
CORS open on localhost. No auth in the demo build.

All amounts in this API are decimal strings in human units with 6 decimals
(`"2.000000"`). The chain uses base units; conversion happens server-side.

## Types

```ts
type VaultStatus = "active" | "frozen";

type VaultView = {
  address: string;                 // bech32 script address
  nftUnit: string;                 // policyId.assetNameHex
  network: "preprod" | "devnet";
  status: VaultStatus;
  policy: {
    perPaymentUsdm: string;
    dailyUsdm: string;
    windowHours: number;
    allowlist: { name: string; address: string }[];
  };
  balance: { usdm: string; ada: string };
  spend: {
    windowStart: string;           // ISO
    windowEnd: string;             // ISO
    spentUsdm: string;
    remainingUsdm: string;
  };
  agent: { keyHash: string; address: string };
  admin: { keyHash: string };
};

type PaymentStatus =
  | "settled"
  | "rejected_policy"
  | "rejected_chain"
  | "pending";

type RejectReason =
  | "per_payment_cap"
  | "daily_cap"
  | "merchant_not_allowed"
  | "vault_frozen"
  | "insufficient_balance"
  | "chain_rejected";

type Payment = {
  id: string;
  createdAt: string;               // ISO
  merchant: { name: string; url: string };
  amountUsdm: string;
  status: PaymentStatus;
  reason: RejectReason | null;
  txHash: string | null;
  explorerUrl: string | null;
  remainingUsdmAfter: string | null;
};

type PurchaseResult = {
  payment: Payment;
  resource: { title: string; body: string } | null;
};
```

## Endpoints

### GET /api/health

```json
{ "ok": true, "network": "devnet", "vaultReady": true }
```

### GET /api/vault

Returns `VaultView`.

### GET /api/payments?limit=20

```json
{ "payments": [ Payment, ... ] }
```

Newest first.

### POST /api/demo/purchase

Body: `{ "merchant": "premium-feed" }`

Runs the full agent flow: 402, policy check, vault transaction, settlement,
resource. Returns `PurchaseResult`. Takes 2 to 25 seconds depending on network.
The frontend shows progress with a client-side step list; the endpoint is
synchronous.

Merchant keys: `premium-feed`, `market-data`, `unlisted-feed`.

`unlisted-feed` is a valid merchant that is not on the allowlist. It always ends
as `rejected_policy` or `rejected_chain` with `merchant_not_allowed`.

### POST /api/demo/over-cap

Body: none. Runs a purchase priced above the per-payment cap against
`premium-feed`. Expected `rejected_chain` with `per_payment_cap`.

### POST /api/vault/revoke

Closes the vault and returns funds to the treasury.

```json
{ "txHash": "…", "status": "frozen" }
```

Idempotent: a second call returns the same body with `409` if already revoked.

## Errors

Non-2xx bodies are `{ "error": "machine_code", "message": "human text" }`.

- `400 invalid_request`
- `409 vault_frozen`
- `502 chain_unavailable`
- `504 settlement_timeout`

## Fixtures

Use these until the backend is live.

```json
{
  "address": "addr_test1wq…",
  "nftUnit": "aa11…4d414e44415445",
  "network": "preprod",
  "status": "active",
  "policy": {
    "perPaymentUsdm": "2.000000",
    "dailyUsdm": "10.000000",
    "windowHours": 24,
    "allowlist": [
      { "name": "Premium Feed", "address": "addr_test1vq…" },
      { "name": "Market Data", "address": "addr_test1vq…" }
    ]
  },
  "balance": { "usdm": "25.000000", "ada": "42.500000" },
  "spend": {
    "windowStart": "2026-12-11T00:00:00.000Z",
    "windowEnd": "2026-12-12T00:00:00.000Z",
    "spentUsdm": "4.000000",
    "remainingUsdm": "6.000000"
  },
  "agent": { "keyHash": "bb22…", "address": "addr_test1vq…" },
  "admin": { "keyHash": "cc33…" }
}
```

```json
{
  "payments": [
    {
      "id": "pay_0003",
      "createdAt": "2026-12-11T14:02:11.000Z",
      "merchant": { "name": "Premium Feed", "url": "http://localhost:4021/premium/report" },
      "amountUsdm": "1.500000",
      "status": "settled",
      "reason": null,
      "txHash": "9f2c…",
      "explorerUrl": "https://preprod.cardanoscan.io/transaction/9f2c…",
      "remainingUsdmAfter": "6.000000"
    },
    {
      "id": "pay_0002",
      "createdAt": "2026-12-11T13:58:44.000Z",
      "merchant": { "name": "Premium Feed", "url": "http://localhost:4021/premium/report" },
      "amountUsdm": "4.000000",
      "status": "rejected_chain",
      "reason": "per_payment_cap",
      "txHash": null,
      "explorerUrl": null,
      "remainingUsdmAfter": "7.500000"
    }
  ]
}
```

## UI states the contract supports

- loading vault, vault unavailable
- policy chips, balance, remaining today
- payment row: settled (tx link), rejected policy (reason), rejected chain (reason), pending
- demo runner: idle, step progress, success with resource, rejection with reason
- revoked state: banner, purchase button disabled
