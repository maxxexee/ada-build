# Glasswing handoff

Updated 2026-12-12. Submission deadline 2026-12-13 18:00 UTC.

## 0. Create path (2026-12-13)

The wizard creates a vault in **two signatures**, down from four. One call to
`POST /api/vaults/create` builds both transactions: the settings script, then
the vault NFT with its three spenders already in the datum and the deposit in
the same UTxO, plus 5 ADA to the agent. The API picks the collateral UTxO and
keeps it out of coin selection, which is what the old fund step was refused for.

One transaction is impossible: the five Plutus scripts are 15 476 bytes and the
node cap is 16 384. The two built in the devnet run are 3 147 and 13 925 bytes.

A wallet with no spare ADA UTxO gets a split first (three 5 ADA UTxOs). That is
the only case that needs a third signature.

Verified on the local devnet: `npm run e2e:create` and `npm run e2e:api`. The
second drives `POST /api/vaults/create`, signs both, spends 1.5 USDM through
the merchant, refuses both bad payments, reads activity and revokes.

Also fixed: the browser agent run and the API e2e sent the vault UTxO as the
x402 nonce, which the merchant refused with `unknown_nonce`. They now echo the
challenge nonce.

## 0.1 Demo runbook

Judge page: <https://glasswing-live.brimble.app/app/#/demo>. Press **Pay 1.5
USDM**. The server builds the payment, signs it with the agent key and submits
it to preprod. The page then shows the transaction link. Each press moves 1.5
tUSDM from the vault to the merchant wallet.

Vault: `addr_test1wpsufp9njz5666unfgsez6k0h28aadatpsk3kut7z9epzjc2f80ja`
(<https://preprod.cardanoscan.io/address/addr_test1wpsufp9njz5666unfgsez6k0h28aadatpsk3kut7z9epzjc2f80ja>).
Opened 2026-12-12 with 20 tUSDM. One demo payment has run. Balance now 18.5
tUSDM and 31.5 ADA.

Four testnet wallets, one job each. Phrases are in `off-chain/.data/` (gitignored,
mode 600). Only addresses are written here.

| Role | Address | Phrase file | Holds |
| --- | --- | --- | --- |
| Owner (admin) | `addr_test1qpvw3l8qjkx5sq5pa3kr07jxe4mtk56h9w94ala2x82rsnmhxrdw0nhhhdawxjnwdva9jpt4a62awtpmmgvhweremk3stj734a` | `preprod-admin.json` | 10,010 ADA, about 1,980 tUSDM |
| Agent (buyer, signs) | `addr_test1qpds4pd93947n2dwt9e06z3qkgaarsajdrg77vty7y0zrewusf76rq2086wl9dg3qzedreuqswlq2x7c2nra7fura2yqqkd8tt` | `preprod-agent.json` | 16 ADA |
| Merchant (seller) | `addr_test1qqcm3ut4d7gsep9c7q4ufcfgjnpp9uf86g4nkfmrjas6j6486skvlpv7vhjkd3ds8jfshtpvrpldzdzauve3rf8650zqp29uwk` | `preprod-merchant.json` | 1.5 tUSDM received |
| Fee placeholder | `addr_test1qrg8jhfn9wzn60ty7s9svcgz5cvvm7g78myafudqqm0arnh2hgpw92z8alufzskldecs88p0wfh2cppenm7de2w05yzqljfylp` | `preprod-fee.json` | nothing; fee is 0 bps, this address is never paid |

The agent phrase is also on the hosted service as `GLASSWING_DEMO_KEY`. Hosted
env on Brimble project `glasswing-live`: `GLASSWING_DEMO_KEY`,
`GLASSWING_FEE_ADDRESS` (the fee wallet above), `GLASSWING_FEE_BPS=0`, plus the
preprod provider settings.

Rules still apply: 2 tUSDM per payment, 10 tUSDM per 24 hour window. 18.5 tUSDM
in the vault is about 12 presses by balance, and the daily cap stops at 6 until
the window turns. The fee rate is 0, so no output goes to the fee wallet.

What the button does not do: it does not use the owner key. The owner wallet only
funded the vault.

Check it:

```
curl -s https://glasswing-live.brimble.app/api/vaults/addr_test1wpsufp9njz5666unfgsez6k0h28aadatpsk3kut7z9epzjc2f80ja
curl -s https://glasswing-live.brimble.app/api/vaults/addr_test1wpsufp9njz5666unfgsez6k0h28aadatpsk3kut7z9epzjc2f80ja/payments
curl -s -X POST https://glasswing-live.brimble.app/api/demo/pay
```

Limits to know:

- The policy panel and the deposit row are a snapshot in
  `frontend/src/pages/DemoVaultPage.tsx`. Balance and payments are read live.
- The demo key is on the server, so anyone with the page can press the button.
  The vault caps bound the loss. Unset `GLASSWING_DEMO_KEY` to disable it.
- The first vault `addr_test1wq4py5...` still holds 18.5 tUSDM and is not used.
  Its owner phrase was lost, so this build cannot operate it.
- There is no public top-up endpoint. The practical reset is a new deploy with
  the owner phrase.

## 1. Live now

- Marketing site: <https://glasswing.brimble.app> (static, Brimble project `glasswing`).
- Full app: <https://glasswing-live.brimble.app> (web service, Brimble project `glasswing-live`).
- The full app serves the marketing site at `/`, the dashboard at `/app/`, and the API at `/api/`.
- Judge vault page: <https://glasswing-live.brimble.app/app/#/demo>.
- Judge vault address: `addr_test1wq4py5npcn5evj8yehul65lc5hhppdcsvygqdv9ztp5mxgscd2u6c`.
- Judge vault explorer: <https://preprod.cardanoscan.io/address/addr_test1wq4py5npcn5evj8yehul65lc5hhppdcsvygqdv9ztp5mxgscd2u6c>.
- The judge vault holds 18.5 tUSDM and 31.5 ADA. It was deployed on preprod on 2026-12-12, and one demo payment of 1.5 tUSDM has settled.
- Live health: <https://glasswing-live.brimble.app/api/health>.
- The marketing site sign-in sends users to the live app.

## 2. What is verified

- `just build`: 7 validators, no Aiken warnings.
- `just test-on-chain`: 32 checks, 0 failed.
- `just test-integration`: devnet up, four-step create, 1.5 tUSDM spend, over-cap refused, unlisted payee refused, agent close refused, admin close. Passed.
- `npm run typecheck` and `npm run build:app` in `frontend`: passed.
- `npm run deploy:preprod`: settings, vault NFT, permissions, and fund transactions confirmed. `deployments/preprod.json` has the values.
- Live `/api/health`: preprod, USDM, API online.
- Live read of the judge vault: active, 18.5 tUSDM, 31.5 ADA.
- Live judge page and overview: rendered in headless Chrome with no console exceptions.
- The live activity endpoint returned the 20 tUSDM funding row and the one settled demo payment.
- Repo is public. The first commit is the `cardano-init` scaffold.

## 3. What is not verified

- Wallet connect and signing in a real browser. Headless Chrome has no CIP-30 extension. The browser create, spend, and close paths have not been clicked.
- A new vault created through the hosted app on preprod.
- A spend from the judge vault through the hosted app.
- Mobile layout.
- The hosted index after a redeploy. `GLASSWING_DATA_DIR=/data` has no volume, so the index resets on redeploy. On-chain money is safe, but the app loses the policy parameters for vaults created earlier.

## 4. Outstanding, ranked

1. Claim the Demeter project before 2026-12-19. The free preprod Blockfrost port is unclaimed. The claim link and user code are in the owner's conversation, not in this repo. Without the claim, the port expires and the API goes offline.
2. Submit the Google Form with the final commit SHA and the hosted app URL.
3. Test wallet signing with Lace or Eternl on preprod. Create one vault, spend 1 tUSDM, then close it.
4. Commit and deploy the local fixes: the startup seed of the demo vault (checked against the deployed address and NFT unit), the payment count hint, and the README corrections. Then recapture `docs/screenshots/app.png`, and change the limit line about the policy snapshot: after the seed ships, the caps and the window usage are read from the index and the chain.
4. Decide whether judges can spend from the funded judge vault. The judge page is read-only. The hosted index does not have the judge vault entry, so the API cannot build a spend for it. To enable it, seed the index and share the test agent phrase. Keep the admin key private.
5. Add a Brimble volume for `/data` if the hosted index must survive redeploys.
6. Optional: set `GLASSWING_FEE_ADDRESS` and `GLASSWING_FEE_BPS` on the hosted service if new vaults should charge the 25 bps fee. The current hosted app charges 0.
7. Optional: move `glasswing.brimble.app` to the full app. Today the marketing site and the app have separate URLs.

## 5. Provider

- The app uses Demeter's Blockfrost-compatible preprod port. Blockfrost is closing, so do not depend on it.
- The Brimble env `DEMETER_API_KEY` is the port key, not the project key. A project key returns 401 on data calls.
- `off-chain/.env.demeter` on the owner's machine holds the project and port keys. It is gitignored. Do not commit it.
- The free port is preprod only.

## 6. Run locally

```bash
cd ada-build
just build
just test-on-chain
```

Preprod API:

```bash
cd off-chain
export DEMETER_API_KEY=<port key>
CARDANO_NETWORK=preprod \
USDM_POLICY_ID=e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c9 \
USDM_ASSET_NAME=0014df10745553444d \
npm run control
```

Dashboard:

```bash
cd frontend
npm run dev
```

The API then listens on `http://127.0.0.1:4000`. The dashboard needs a CIP-30 wallet on a test network.

## 7. Submission facts

- Repo: <https://github.com/maxxexee/ada-build>
- Hosted app: <https://glasswing-live.brimble.app>
- Marketing site: <https://glasswing.brimble.app>
- Final SHA: run `git rev-parse HEAD` on `main`. The final commit is the one that contains this file.
- The root `.env` has no keys or mnemonic. It holds local connection URLs only.
- ContractsLibrary is used through `@contracts-library/meshjs` and the on-chain `contracts-library-aiken` dependency.

## 8. Landmines

- Do not commit `.env.demeter`, the port key, or the agent phrase.
- Do not redeploy the web service after a judge creates a vault unless the index is persisted.
- The judge page is static and read-only. It does not call the API.
- The hosted index is scoped to the admin wallet and starts empty.
- A Demeter project key cannot read chain data. Use the port key.
- The free Demeter port expires on 2026-12-19 if it is not claimed.
