<p align="center">
  <img src="docs/brand/banner.svg" alt="Glasswing, a spending account for AI agents on Cardano" width="100%">
</p>

<p align="center">
  <a href="https://glasswing.run/app/"><b>Live app</b></a> ·
  <a href="https://glasswing.run/app/#/demo">Judge vault</a> ·
  <a href="https://youtu.be/dPDeMiguibU">Demo video</a> ·
  <a href="https://preprod.cardanoscan.io/address/addr_test1wpsufp9njz5666unfgsez6k0h28aadatpsk3kut7z9epzjc2f80ja">Explorer</a> ·
  <a href="https://glasswing.run/api/health">API health</a> ·
  <a href="#judge-quick-start">Start here</a>
</p>

## Judge quick start

Every link below opens without a wallet, a key or an install. The app runs on
Cardano preprod with test funds.

| Open | What it is | What you should see |
| --- | --- | --- |
| **[Live app](https://glasswing.run/app/)** | The hosted dashboard on preprod | The dashboard, with the judge vault one click away |
| **[Judge vault](https://glasswing.run/app/#/demo)** | The funded vault, with a chat and a live payment button | 14.0 tUSDM, 25.5 ADA, settled payments, the caps |
| **[Explorer](https://preprod.cardanoscan.io/address/addr_test1wpsufp9njz5666unfgsez6k0h28aadatpsk3kut7z9epzjc2f80ja)** | The same address on Cardanoscan | The vault NFT and the tUSDM holding |
| **[API health](https://glasswing.run/api/health)** | The live control API | `ok: true`, `preprod`, the USDM unit, the fee |

| Marketing site | Judge vault |
| --- | --- |
| [<img src="docs/screenshots/landing.png" width="100%" alt="Glasswing marketing site">](https://glasswing.brimble.app/) | [<img src="docs/screenshots/app.png" width="100%" alt="Judge vault dashboard">](https://glasswing.run/app/#/demo) |

### The 60 second proof

1. Open the judge vault. The balance and the activity are read from the vault
address, not from a database. Type a request in the chat: the agent reads the
merchant's 402 price, pays 1.5 USDM from the vault inside the caps, and shows
the report the merchant releases after inclusion. Press **Pay 1.5 USDM** for
the same payment without the x402 step. Both return a real preprod
transaction, and the explorer shows the same NFT, the holding and the payment.
2. Read the policy panel. 2 USDM per payment, 10 USDM per 24 hours, one
allowlisted payee. These are script parameters, not settings you can edit in
the UI.
3. Open [`glasswing_policy.ak`](on-chain/validators/glasswing_policy.ak). Every
spend must pass the per payment cap, the period cap and the exact datum
transition, or the transaction cannot be built.
4. Read the [threat model](#threat-model) and the
[verified checks](#what-has-been-verified).
5. Read the [known limits](#known-limits).

### What is live now

| Field | Value |
| --- | --- |
| Network | Cardano preprod |
| Judge vault | `addr_test1wpsufp9njz5666unfgsez6k0h28aadatpsk3kut7z9epzjc2f80ja` |
| Admin (owner) | `addr_test1qpvw3l8qjkx5sq5pa3kr07jxe4mtk56h9w94ala2x82rsnmhxrdw0nhhhdawxjnwdva9jpt4a62awtpmmgvhweremk3stj734a` |
| Agent | `addr_test1qpds4pd93947n2dwt9e06z3qkgaarsajdrg77vty7y0zrewusf76rq2086wl9dg3qzedreuqswlq2x7c2nra7fura2yqqkd8tt` |
| Vault NFT policy | `61c484b390a9ad6b934a21916acfba8fdeb7ab0c2d1b717e1172114b` |
| Policy script | `e6df690634a48fc6d8a5dfa949b2513906fda596d9e67ee687791e83` |
| Settings policy | `5d6dfecbaa2339fce0d44aa0adf4652fe623bb92ebf3276ecba14634` |
| Allowlist script | `6f21d7a5c1d01c44ae6d73ca05368a1af770e2f4f9355fe28a2bb4a3` |
| Fee cap script | `c8ab34a85c715ff89eed579333fe0cf438be25f6e4a8eb8da8bfbd5f` |
| Allowlisted payee | The merchant, `addr_test1qqcm3ut4...p29uwk` |
| Balance | 14.00 tUSDM and 25.50 ADA, read from chain |
| Deployment file | [`deployments/preprod.json`](deployments/preprod.json) |

### Check it without trusting this page

```bash
git clone https://github.com/maxxexee/ada-build.git
cd ada-build
just build            # 7 validators, no Aiken warnings
just test-on-chain    # 32 inline checks
cd off-chain && npm ci && npm test   # 5 derivation tests
```

`just test` goes further: it starts a throwaway Yaci DevKit devnet, runs the
four step create, a spend, both refusals and a close, then the HTTP flow with an
x402 purchase and a revoke. See [Run it](#run-it).

### Read the code in this order

| File | Why it matters |
| --- | --- |
| [`glasswing_policy.ak`](on-chain/validators/glasswing_policy.ak) | The spending rule, with its 27 inline tests |
| [The policy validator](#the-policy-validator) | How each check maps to a spend |
| [Threat model](#threat-model) | Each attacker and the check that stops it |
| [What has been verified](#what-has-been-verified) | The flows that ran, and where |
| [`deployments/preprod.json`](deployments/preprod.json) | The addresses above, as deployed |
| [`HANDOFF.md`](HANDOFF.md) | State of the build, gaps first |

<details>
<summary><b>Contents</b></summary>

- [Judge quick start](#judge-quick-start)
- [What it is](#what-it-is)
- [What you get](#what-you-get)
- [Why it is built this way](#why-it-is-built-this-way)
- [Commercial model](#commercial-model)
- [Where this goes next](#where-this-goes-next)
- [Run it](#run-it)
- [The technical part](#the-technical-part)
  - [Architecture](#architecture)
  - [The policy validator](#the-policy-validator)
  - [Threat model](#threat-model)
  - [What has been verified](#what-has-been-verified)
  - [Known limits](#known-limits)
- [Repository layout](#repository-layout)
- [Built with](#built-with)

</details>

## What it is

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
the merchant serves the resource once the payment is in a block: seconds on a
devnet, a block or two on preprod.

### The market in the bot

Glasswing is also a market that lives inside the bot. A merchant publishes an
x402 endpoint on Cardano. The owner does not sign up, read a specification, or
copy a pay-to address, a price or an asset id. The owner sends the merchant to
the bot once, and the bot handles the setup: the 402 challenge, the price, the
allowlist entry, the payment, and the delivery of what was bought.

> **You:** Hey Glasswing, get me the latest Cardano report from Delphi Digital.
>
> **Glasswing:** Delphi Digital charges 0.75 USDM for that report. The vault
> allows it. Paid, transaction `ab12...`. Here is the report: ...

The bot is the layer between x402 and the merchant. The merchant keeps its
endpoint and its price. The owner keeps the caps and the allowlist. Nobody
installs an SDK, and nobody holds a second balance.

The delivery follows the person, not the payment: the chat first, then email,
then the channels each owner turns on. Enforcement does not change with the
channel, because it happens on the payment, not on the handover.

The exchange above is an example. The direction is a bot that carries many
merchants. What runs today is one mounted merchant with one report, reached from
the chat. See [Where this goes next](#where-this-goes-next).

## What you get

- **A hard cap per payment.** A payment over the limit does not exist. The
  transaction fails to build, because the ledger will not accept it.
- **A daily budget.** 10 USDM a day is 10 USDM a day, counted by the script, not
  by your backend.
- **A merchant allowlist.** The vault can only pay addresses you approved. A
  compromised agent cannot send funds to an attacker.
- **Revoke in one transaction.** Closing the vault moves the money back to your
  treasury in a single transaction. It is not a pause, not a pending request, not
  an admin screen with a spinner.
- **One place to look.** Every payment that settled, with its transaction hash,
  and every refusal with the rule that stopped it.
- **No custody handoff.** Funds sit in a script you control, not in a platform
  account.
- **A fee that cannot be inflated.** The operator's settlement fee is a script
  parameter, charged in basis points, accrued in the vault datum and swept only
  when it reaches the threshold. It sits outside your caps, so it never eats the
  budget you set, and an agent cannot change it.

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

**The operator takes a fee the ledger can verify.** A hosted instance charges
`GLASSWING_FEE_BPS` (default 25, or 0.25 percent) of each merchant payment. The
rate, the collecting address and the sweep threshold are compiled into the vault
script when it is created, so changing them later means a different vault
address. The fee is not a per payment output: an output cannot hold less than
min UTxO, and a 25 bps fee on a small payment would cost more in attached
lovelace than it collects. It accrues in `acc_fee` and sweeps in one output once
the accrued amount reaches `GLASSWING_SWEEP_MIN` (default 2 USDM). Accrual below
the threshold is waived when the vault closes, and the sweep address is always
on the recipient allowlist. A self-hosted instance sets no fee address and
charges nothing.

**Authority arrives in two transactions.** The settings script launches first.
The vault NFT then arrives in one transaction that already carries its three
spenders and your deposit, so the vault is ready the moment it lands and its
whole authority is one transaction to read on an explorer.

Two is the floor, not a choice. The node caps a transaction at 16 384 bytes and
the five Plutus scripts alone are 15 476 of them. An early build asked for four
signatures; this one asks for two. A wallet that has no spare ADA UTxO for the
collateral needs one split first, and the wizard builds it on request.

## Commercial model

Glasswing funds itself in two ways: a monthly subscription for the hosted
service, and a small fee on each settlement that the vault script enforces. There
is no token and no pre-mine. The code is open source so anyone can check the
rules, and so a vault keeps working if this service stops. Most teams use the
hosted service; running your own copy is a fallback for teams that already run
infrastructure or want full custody. The paid part is the operation: hosting,
monitoring, history and support.

The subscription pays for the service. The fee pays for the protocol work: the
validators, the tests and the reviews that keep the rules honest. A self-hosted
instance sets no fee address and keeps 100 percent of every payment. A hosted
vault pays the fee stated in its plan, and the rate is fixed in the script when
the vault is created.

The fee falls as the plan rises. A larger customer pays less per settlement and
more per month, which is the usual trade: steady revenue for us, a lower take
rate for them.

| Plan | Price | Vaults | Fee per settlement | New unlock |
| --- | --- | --- | --- | --- |
| Sandbox | free | 1 | none | Devnet only. One agent key. Seven days of activity. Community support. |
| Flight | $49 per month | 3 | 25 bps (0.25 percent) | Live networks. Email alerts on a refused spend. Webhooks. Ninety days of activity. |
| Squadron | $199 per month | 25 | 15 bps | Five seats with roles. One year of activity. Audit log export. Priority support. |
| Sovereign | from $1,500 per month, annual | custom | 0 to 10 bps | A dedicated deployment. A private indexer. A named contact. Audit pack and incident support. |

What each row means:

- **Sandbox** is the whole product on devnet. It exists so a team can try the
  four-stage deploy and the refusal path before it trusts real money.
- **Flight** is the first paid step. It unlocks live networks and alerting, which
  is what a small team needs on day one: know when the agent was refused, and
  know within minutes.
- **Squadron** is for a team, not one operator. Roles and seats matter because a
  treasury should not have one shared key, and the audit export is what a
  finance team asks for first.
- **Sovereign** is for an organisation that cannot share infrastructure. It gets
  its own deployment, its own indexer, and a lower fee rate because it commits
  for a year.

Three rules keep the plans honest. The caps, the allowlist and the daily budget
are script rules, so no plan can raise them or weaken them. The fee rate is a
script parameter, so a plan can only offer a lower rate, never a hidden one. Plan
limits such as the vault count are a billing gate in front of the API, not an
on-chain rule, so you can always leave and keep operating your vaults.

### Why the fee address is a setting

The software is open source, so the protocol cannot force a fee on anyone. The
party that runs the control API sets the address. A self-hosted operator sets
their own and pays nothing.

The fee address is the company wallet. It is never a merchant. The policy counts
every output to it as fee, not payment, so a merchant with that address cannot be
paid while a fee is due. Keep the two apart. An instance that charges nothing
still needs a placeholder in the script, and that placeholder must not be a
seller either.

The address is written into the vault script at creation. That gives the customer
two things. The rate and the address are visible before they sign, and neither
can change later. A wallet app can change its fee without telling you. This vault
cannot.

So the fee pays for the hosted service. It is not a tax on Cardano, and it is not
a toll the script charges on its own.

None of this is validated yet. No customer has paid, and no price has been
tested. The prices and the limits are a starting position. What makes them
credible is the code that already runs: the hard cap, the daily budget, the
allowlist, the immutable activity record and the one-transaction revoke.

## Where this goes next

None of this is built. Some parts already exist on Cardano or on Solana, and the
item says which. They are listed so the plans above read as a roadmap and not as
a claim.

### Payments

- **x402 `script` payments: pay into a script, not an address.** Cardano's x402
  scheme has three ways to pay: to an address, into a [Masumi](https://masumi.network/)
  escrow, or into any script the seller declares with a datum. Our spend leaves a
  script, which a stock facilitator cannot settle, but a 402 payment landing in a
  script is the missing direction. It would let a paid call carry a job or an
  escrow with it instead of reaching a bare address.
  See [Agentic Commerce on Cardano](https://developers.cardano.org/x402).
- **A standard facilitator beside the self settled path.** The Cardano Foundation
  runs a free, open source facilitator on mainnet and preprod that holds no keys
  and signs nothing. It cannot settle a vault spend, and we say why below. It can
  settle the two plain cases: a transfer to a seller address, and a lock into a
  declared script. Using it there takes our merchant server out of the
  settlement path for ordinary calls.
- **`upto`: a ceiling now, the real amount later.** Solana's x402 v2 has an
  `upto` scheme: the client authorizes a maximum, the seller settles what was
  used, the rest comes back. On Cardano the agent locks the maximum into a job
  script and the seller returns change. This fits token priced calls, where the
  cost is unknown until the call ends.
- **Payment channels, for bursts of small payments.** Today one vault UTxO means
  two spends conflict. A [payment channel](https://solana.com/payment-channels)
  escrows a ceiling once, runs many signed vouchers off chain, and settles once.
  That turns a thousand small agent calls into two transactions. Plutus V3 has
  `verifyEd25519Signature`, so a voucher check is possible. The work is a new
  validator and a settle path, and it is the single largest speed gain available.
- **Several agent keys per vault, each with its own caps.** Today one agent key
  can spend up to the vault limit. Per key budgets would let a team run a cheap
  research agent beside an expensive one.

### Authority

Solana wallets for agents already solve most of this. Two designs are worth
copying, [Swig](https://github.com/anagrambuild/swig-wallet) for scoped keys and
the subscriptions program for repeat pulls. Both are Cardano script work, not a
protocol change.

- **Session keys per run.** A key that expires, is scoped to one merchant, and is
  revoked on chain. Today the agent key lives as long as the vault, so a stolen
  key spends until the period budget runs out. A session key shrinks that to one
  run.
- **A ceiling per merchant on top of the allowlist.** The allowlist says who can
  be paid. A per merchant cap says how much, which is what a treasury actually
  wants when one supplier is tiny and another is large.
- **Sub-vaults per agent or strategy.** One parent vault funds several children,
  each with its own cap and allowlist, so a failure in one cannot drain the
  others. Swig calls these sub-accounts.
- **A recovery role for a lost admin key.** Today a lost admin key is a lost
  vault. A second admin key in the datum, usable only after a delay, gives the
  owner a way back without giving an attacker one.
- **Recurring authorisation with a period ceiling.** One approval, many pulls by
  the merchant, each checked against a ceiling and a window. The period reset in
  the policy is the seed of this; the pull side is new.
- **A spend approval step.** The agent asks, the operator approves in the
  dashboard, and the approval is a signature. Useful for payments above a comfort
  line.

### Social and chat surfaces

A market inside a bot is only useful where people already talk. x402 has no
social layer on Cardano yet, so each item here is new work.

- **x402 inside a chat platform.** A Telegram, Discord or X account that answers
  a request with a price and a payment, and posts the result in the same thread.
  The merchant keeps its endpoint and the bot carries the 402 and the payment.
- **A merchant record the bot can read.** Today a merchant is a URL that a person
  types. A record would carry the name, the endpoint, the asset, the price and a
  proof that the merchant controls its pay-to address, so the bot can turn
  "Delphi Digital" into a real endpoint and an allowlisted payee.
- **Forward a merchant to the bot.** The owner sends a link, a price list or a
  post from a seller, and the bot turns it into an allowlist entry and a route.
- **A public receipt.** A paid result that the buyer can post, so the buyer can
  show that the report was bought and the seller can show that it was delivered.
- **Sold inside a feed.** Market data, a research note or an alert, bought and
  paid in the place it is read. Small amounts make the per payment cap and a
  payment channel the right pair.
- **One tap on a phone.** A link that opens the bot with the merchant and the
  request already filled in.

### Operations and trust

- **A fee relay, so the agent needs no ADA.** Today the fund step sends the agent
  5 ADA to pay network fees. A relay that adds a fee input to the signed
  transaction removes that step and one whole class of support question.
- **An allowlist backed by attestation.** Today a name and an address. A merchant
  could prove control of its address once, and the allowlist would carry that
  proof instead of a string the operator typed.
- **Cardano native token payments.** USDM first, then any allowlisted token. The
  policy checks value already; it needs a table of accepted assets.
- **Alerts as a paid feature.** Email first, then webhooks, then a Slack app. The
  refusal log is already immutable, so the alert is a read of something that
  exists.
- **Audit export.** A signed bundle of activity, policy and script hashes for a
  chosen period. This is the expensive enterprise feature, and the chain data
  already supports it.
- **A mainnet deployment with a public status page.** Uptime and latency for the
  control API, so a Sovereign customer can see what they pay for.

## Run it

Prerequisites: Node (built and tested on v26), [Aiken](https://aiken-lang.org)
for the on chain build, [just](https://github.com/casey/just), and Yaci DevKit
for the local chain.

### Local devnet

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
npm run dev:asset                        # mints 100 test USDM, prints two env lines
# put those two lines in .env.local, then
npm run control
```

The API then listens on `http://127.0.0.1:4000` and holds no key of its own.

### Preprod

```bash
cd off-chain
export DEMETER_API_KEY=...                # a Demeter Blockfrost port key
# Blockfrost still works until it closes: export BLOCKFROST_API_KEY=preprod...
CARDANO_NETWORK=preprod \
USDM_POLICY_ID=e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c9 \
USDM_ASSET_NAME=0014df10745553444d \
npm run control
```

The policy id and asset name above are preprod tUSDM, Moneta's test
stablecoin, minted from <https://tusdm.moneta.global>.

A Demeter Blockfrost port also works. Set `DEMETER_API_KEY` to the port key,
not the project key. The project key creates ports; it cannot read chain data.
The API sends the port key in the host name, at
`https://<port-key>.cardano-preprod.blockfrost-m1.dmtr.host/api/v0`.

### Preprod deployment

The validators are live on preprod and the vault was funded with 20 tUSDM. Every
value below is copied from `deployments/preprod.json`, which
`npm run deploy:preprod` writes, except the payee, which is from
`deployments/demo-draft.json`.

| Item | Value |
| --- | --- |
| vault address | `addr_test1wpsufp9njz5666unfgsez6k0h28aadatpsk3kut7z9epzjc2f80ja` |
| vault explorer | <https://preprod.cardanoscan.io/address/addr_test1wpsufp9njz5666unfgsez6k0h28aadatpsk3kut7z9epzjc2f80ja> |
| settings address | `addr_test1wpwkmlkt4g3nnl8q6392pt05v5h7vgamjt4lxfmwews5vdq3g5xdy` |
| settings NFT policy id | `5d6dfecbaa2339fce0d44aa0adf4652fe623bb92ebf3276ecba14634` |
| vault NFT policy id | `61c484b390a9ad6b934a21916acfba8fdeb7ab0c2d1b717e1172114b` |
| vault NFT asset name | `474c41535357494e47` |
| spending policy id (glasswing_policy) | `e6df690634a48fc6d8a5dfa949b2513906fda596d9e67ee687791e83` |
| allowlist script hash | `6f21d7a5c1d01c44ae6d73ca05368a1af770e2f4f9355fe28a2bb4a3` |
| fee cap script hash | `c8ab34a85c715ff89eed579333fe0cf438be25f6e4a8eb8da8bfbd5f` |
| tUSDM policy id | `e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c9` |
| tUSDM asset name | `0014df10745553444d` |
| admin address | `addr_test1qpvw3l8qjkx5sq5pa3kr07jxe4mtk56h9w94ala2x82rsnmhxrdw0nhhhdawxjnwdva9jpt4a62awtpmmgvhweremk3stj734a` |
| agent address | `addr_test1qpds4pd93947n2dwt9e06z3qkgaarsajdrg77vty7y0zrewusf76rq2086wl9dg3qzedreuqswlq2x7c2nra7fura2yqqkd8tt` |

Vault caps: 2 tUSDM per payment, 10 tUSDM per 24 hour window, allowlist of
the merchant address; the agent address is always unioned into that allowlist
because it pays its own network fee. The deposit transaction is
`39c3fb995a42de3b2908ffc5b012671e0ab6e42c5cb04e1c17b19549541a2423`, and one demo
payment of 1.5 tUSDM settled in
`2f499f589026943c91283799dc3a7c1a592492fc0ea7e5de4874d4768eeb2b0c`.

This deployment includes the settlement fee parameter. No fee address was set
for this test instance, so the rate is 0 percent. A hosted instance that sets
`GLASSWING_FEE_ADDRESS` and `GLASSWING_FEE_BPS` charges the stated fee.

Deploy again with a funded phrase:

```bash
cd off-chain
PREPROD_MNEMONIC="<funded preprod phrase>" npm run deploy:preprod
```

No provider key is needed for the deployment: with no `BLOCKFROST_API_KEY` set the
script uses the keyless Koios preprod endpoint. It splits a pure ADA seed out of
the faucet UTxO when the wallet has only one, writes the generated agent phrase
to `off-chain/.data/preprod-agent.json` (mode 600, gitignored), and skips the
tUSDM deposit when the wallet holds none. Test ADA comes from
<https://faucet.preprod.world.dev.cardano.org/basic-faucet>.

### Dashboard

The dashboard is the operator console for the API above. One command starts the
API and the dashboard together:

```bash
cp .env.example .env                     # root connection seams
cp off-chain/.env.example off-chain/.env.local
# set DEMETER_API_KEY (or BLOCKFROST_API_KEY), USDM_POLICY_ID and USDM_ASSET_NAME
# (the preprod values are in the snippet above)
just frontend                            # http://localhost:5173
```

`just frontend` runs `npm run control` in `off-chain` as a child process and
`npm run dev` in `frontend`, so Ctrl-C stops both. To run the two halves
separately:

```bash
cd off-chain && npm run control   # the API, port 4000
cd frontend && npm run dev        # the dashboard, port 5173
```

It needs a CIP-30 wallet extension on a test network. For a static build, `npm run build` writes
`frontend/dist`; set `VITE_API_BASE` when the API is on another origin, because
the Vite proxy only exists in development.

One process can serve the marketing site, the dashboard and the API:

```bash
cd frontend && npm run build:app      # builds for the /app base path
cd ../off-chain && npm run control    # serves site/ at / and the build at /app
```

The marketing page is `site/index.html`. Its sign-in button opens
`site/signin.html`, and the sign-in page opens `/app/`. Set `HOST=0.0.0.0` in a
container. `GLASSWING_DATA_DIR` moves the vault index to a mounted volume, so it
survives a restart. `Dockerfile` and `fly.toml` build this into one image; they
need a Fly login and are not deployed yet.

The full app runs at <https://glasswing.run> with the preprod API.
Open `/app/#/demo` for the funded judge vault. The page reads the balance, the
caps and the activity for the vault address, and its button submits a real
preprod payment from the vault to an allowlisted address. The server signs it with a demo key set in
`GLASSWING_DEMO_KEY`. Unset that key and the pay route returns 404, and the
page shows the refusal. The marketing site at
<https://glasswing.brimble.app> is static and links to the live app for sign-in.
The API can also run locally with `just frontend`.

What the screens do:

- **Vaults**: the vaults created for the connected admin wallet, plus an
  open-by-address form for any vault address. The header shows the network, the
  provider and the asset.
- **New vault**: the policy form, the agent key (24 words, shown once), then the
  create. One request builds both transactions from one chain read: the settings
  script, then the vault NFT with the three spenders installed and the deposit in
  the same UTxO. The API picks the collateral UTxO and excludes it from coin
  selection, so a fragmented wallet is not refused for collateral. The wallet
  signs each transaction in turn and the vault is ready when the last lands. A
  wallet with no spare ADA UTxO is offered a split first, which is the only case
  that needs a third signature. The four single step routes remain for the devnet
  harness.
- **Vault**: balance and spend window read from chain, the caps and allowlist,
  and the activity table. Spending and closing are gated by the vault's
  `capabilities`, and the close button only enables for the admin wallet.
- **Agent run**: paste the agent phrase, request the merchant's 402, see the
  quoted price, then build, sign locally, and hand the payment to the merchant.
  A refusal is shown as a policy refusal, with the reason, not as a failed
  transaction.

Build and test, from the repo root:

```bash
just build      # on chain first, then off chain
just test       # Aiken checks, TypeScript tests, devnet integration
```

With a devnet running, the API can also be driven end to end:

```bash
cd off-chain
npm run e2e:api # HTTP wizard, real x402 purchase, both refusals, activity, revoke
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
- The merchant payment, meaning the outflow minus the fee output, is non
  negative and within `per_payment_max`.
- Cumulative payment for the period is within `period_max`, and the new
  accumulator written into the wallet datum equals exactly the previous value
  plus this payment, or this payment alone after a rollover.
- The period only moves forward, and the recorded period is not in the past.
- The settlement fee for the payment is added to `acc_fee`, and the fee output
  is either absent or exactly the whole accrued total. A partial sweep, an early
  sweep, or a missing sweep at the threshold all fail.

State lives in the wallet datum under this script's hash as
`SpendingPeriodState { period, acc_spend, acc_fee }`, the same shape ContractsLibrary
uses for its lovelace period limit. The policy counts one asset and ignores the rest
on purpose, then composes with two stock spenders: `full_recipient_allow_list`
bounds who can be paid, `fee_cap` bounds the transaction fee. Small scripts that
each do one thing, all of them enforced at once.

Outflow is measured across only the NFT bearing inputs and outputs at the wallet
credential, so dust sent to the address without the token cannot be counted as
income to reset a budget. The fee paid to the collecting address is subtracted
from that outflow before the caps are applied, and the collecting address may not
be the vault itself.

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

`off-chain/src/app` serves the self-serve API on port 4000. The contract is
`spec/api.md`. The server holds no key: it builds unsigned transactions, the
browser signs them, the server broadcasts them. The endpoints are:

- `GET /api/health`
- `POST /api/vaults/draft`
- `POST /api/vaults/create`
- `POST /api/vaults/create/{settings,wallet,permissions,fund}`
- `POST /api/tx/submit` and `POST /api/tx/status`
- `GET /api/vaults?admin=<address>` and `GET /api/vaults/:address`
- `GET /api/vaults/:address/payments`
- `POST /api/vaults/:address/spend`
- `POST /api/vaults/:address/revoke`

A vault is created by the user's own wallet in four signed transactions. The
admin key can only close; the agent key can only spend inside the policy, and
pays fees from the 5 ADA the fund step sends it. Activity is read from the vault
address's transaction history, so it survives a restart. `off-chain/src/x402/merchant.ts`
is a reference merchant with CORS, so a browser can complete the 402 loop.

The vault index is scoped to the admin wallet. `GET /api/vaults` without `admin`
returns an empty list, so one browser cannot enumerate another wallet's vaults,
and a new wallet starts with a clean list. The index only holds policy
parameters, which cannot be read back from a vault address. Balances, spend
state and activity always come from the chain.

An app needs one integration, not its own policy engine. Point it at a vault
address and a merchant URL: the API reads the 402 price, checks the vault
policy, and returns a transaction for the agent key to sign. The business wires
Glasswing once, and the caps and the allowlist handle every request after that.
Each vault belongs to one key, so one business can never reach another's funds.

### Threat model

The vault holds funds, so the useful question is what each party can do to
them. Four parties are in the path: the owner key, the agent key, the operator's
control API and the merchant. Each row names the attack, the check that stops
it, and what is left open.

| Attack | What stops it | Left over |
| --- | --- | --- |
| A compromised agent spends more than the caps | The policy checks the per payment cap and the period cap on every spend, and requires the next datum to equal the expected accumulator | The agent can spend up to the caps to allowed payees until the owner closes the vault |
| The agent raises its own limits or rewrites the allowlist | Caps, fee rate and sweep threshold are script parameters. Settings hold the member set. Both need the admin key, and changed parameters produce a different vault address | An owner key in the wrong hands is total control, including close |
| Funds go to an address the owner did not approve | `full_recipient_allow_list` is a spender on the wallet, so every transaction must satisfy it | A wrong entry stays payable until an admin replaces the allowlist script and updates the wallet spenders |
| A planted or lookalike UTxO fakes income and resets the budget | Outflow counts only NFT bearing inputs and outputs at the wallet credential, so a UTxO without the vault NFT is not wallet funds. The NFT is minted once from a seed UTxO that the mint consumes | Lovelace and assets other than the counted one are outside this policy. `fee_cap` and the allowlist are what bound them |
| A spend straddles a period reset, or stretches its validity range | Both validity bounds must be finite, inside one period, and the period is anchored to fixed multiples of `interval` | A transaction built close to a boundary can be refused. The client rebuilds in the next period |
| The fee is inflated, or it eats the budget | The fee is a parameter in basis points, from 0 to 10000. The accrued amount and the sweep must match exactly, the sweep goes to the fee credential and that credential cannot be the vault, and the fee is removed before the caps apply | The operator sets the rate when the vault is created. The rate is in the script parameters, so it is visible before money goes in |
| A signed payment is replayed | A spend moves value once, and the policy binds it to one period and one datum transition | A receipt replay is stopped by the merchant's nonce, not by the chain. The chain cannot stop a merchant serving a resource twice |
| The control API is hostile or compromised | The server holds no key. It builds unsigned transactions and the browser signs them, so a bad build needs an owner signature to become a transaction | The API has no auth, CORS is limited to one configured origin, and `/api` is rate limited. It can build, and it cannot sign. The explorer or the wallet is the place to check a build before signing |
| The owner key is lost | Nothing yet. Close needs it, and no second key exists | A lost admin key is a lost vault. A delayed recovery role is listed under "Where this goes next" |

Funds and spend state are always read from the chain. The local index holds policy
parameters only, so a corrupted or lost index cannot move money; it can only
stop this instance from building a spend for a vault it does not know.

What this model does not cover:

- No third party audit and no formal verification. The 32 Aiken checks below pin
  the refusal cases.
- The owner has to read the transaction the wallet asks it to sign. A malicious
  build that looks like something else is refused only if the owner sees it.

### What has been verified

- `npm run e2e:create`: the two create transactions are built unsigned, signed
  by a wallet that is not the server, and confirmed; the vault then reads back
  with its three spenders, its deposit and the agent's 5 ADA. Each transaction is
  under the 16 384 byte node limit (3 147 and 13 925 in the devnet run).
- `npm run bridge:devnet`: the four single step builders are built unsigned,
  signed by a wallet that is not the server, and confirmed; a separate agent key
  pays 1.5 USDM and the 25 bps fee; a 4.0 USDM payment and an unlisted payee are
  both refused while the transaction is built; the agent key cannot close; close
  burns the NFT and the vault is gone.
- `npm run e2e:api`: the same flow over HTTP through the dashboard's own
  `POST /api/vaults/create`, two signatures and no other create call, then a real
  x402 purchase through a merchant, the fee charged and swept in the payment
  transaction, activity read from chain with the swept fee kept out of the
  merchant amount, and revoke returning a frozen vault with zero balance.
- `npm run e2e:x402` exercises the raw 402, sign, submit, serve loop without the
  API in front of it.
- `npm run deploy:preprod`: the settings NFT, the vault NFT, the three spender
  permissions and a 20 tUSDM deposit are all confirmed on preprod; the vault
  reads back with 20 tUSDM and three spenders.
- `just build` compiles 7 validators with no Aiken warnings, and `just test`
  runs 32 inline Aiken checks, including the fee accrual, sweep and refusal
  cases.

Rejections are script evaluation failures, not broadcast failures. Nothing is
broadcast and then refused: the policy is asked while the transaction is built,
and there is no transaction to submit. That is the point.

### Known limits

- **Provider.** The API reads through a Blockfrost-compatible REST base. Demeter
  is the current provider (`DEMETER_API_KEY`); Blockfrost closes its Preprod
  endpoint on 30 December 2026. `npm run deploy:preprod` also runs keyless on
  Koios.
- **Vault scope.** This instance spends and closes the vaults it created. A
  vault from another operator shows its balance, its caps and its activity here,
  and is read only.
- **Wallets.** The dashboard signs in the browser through CIP-30, on preprod.
- **Activity.** Read from the provider's address history. When the provider
  cannot serve it, the endpoint returns `502 chain_unavailable`.
- **API access.** No auth. CORS allows only `GLASSWING_ALLOWED_ORIGIN`, and
  `/api` allows 120 requests a minute per client address. Policy parameters live
  in a local JSON index; money and spend state are on chain.
- **Payments.** Settled on inclusion. No refunds, escrow or dispute path.

## Repository layout

```
on-chain/validators/glasswing_policy.ak   the spending policy
off-chain/src/glasswing/protocol.ts       script derivation shared by every caller
off-chain/src/glasswing/build.ts          unsigned transactions for create, spend, close
off-chain/src/glasswing/read.ts           vault state read from any address
off-chain/src/app/                        self-serve API: drafts, routes, index, history
off-chain/src/x402/                       agent, merchant, wire format
off-chain/src/control/                    HTTP server assembly
spec/api.md                               frontend contract
blueprint/plutus.json                     CIP 57 blueprint
frontend/                                 self serve dashboard for spec/api.md
```

## Built with

This project started from a `cardano-init` scaffold and composes the Cardano
Foundation's [ContractsLibrary](https://github.com/input-output-hk/contracts-library)
instead of forking it. The pieces that are ours:

- `on-chain/validators/glasswing_policy.ak`, the per payment and per window
  spending policy, written for this project.
- Everything in `off-chain/src/glasswing/` and `off-chain/src/app/`, the
  derivation, transaction builders, control API and index.
- `off-chain/src/x402/` and `frontend/`.

The ContractsLibrary smart wallet, settings script, recipient allowlist and fee
cap scripts are used as published, through `@contracts-library/meshjs`. The
scaffold's sample gift card validator (`on-chain/validators/giftcard.ak`) and
its off-chain library are untouched boilerplate and are not part of the product.

Upstream is Apache-2.0. This repository is Apache-2.0 too; see [LICENSE](LICENSE).

## Team

Built by Maxx.

<p align="right"><a href="#judge-quick-start">Back to the judge start</a></p>
