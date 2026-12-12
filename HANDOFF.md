# Glasswing handoff

Updated 2026-12-12. Submission deadline 2026-12-13 18:00 UTC.

## 1. Live now

- Marketing site: <https://glasswing.brimble.app> (static, Brimble project `glasswing`).
- Full app: <https://glasswing-live.brimble.app> (web service, Brimble project `glasswing-live`).
- The full app serves the marketing site at `/`, the dashboard at `/app/`, and the API at `/api/`.
- Judge vault page: <https://glasswing-live.brimble.app/app/#/demo>.
- Judge vault address: `addr_test1wq4py5npcn5evj8yehul65lc5hhppdcsvygqdv9ztp5mxgscd2u6c`.
- Judge vault explorer: <https://preprod.cardanoscan.io/address/addr_test1wq4py5npcn5evj8yehul65lc5hhppdcsvygqdv9ztp5mxgscd2u6c>.
- The judge vault holds 20 tUSDM and 33.5 ADA. It was deployed on preprod on 2026-12-12.
- Live health: <https://glasswing-live.brimble.app/api/health>.
- The marketing site sign-in sends users to the live app.

## 2. What is verified

- `just build`: 7 validators, no Aiken warnings.
- `just test-on-chain`: 32 checks, 0 failed.
- `just test-integration`: devnet up, four-step create, 1.5 tUSDM spend, over-cap refused, unlisted payee refused, agent close refused, admin close. Passed.
- `npm run typecheck` and `npm run build:app` in `frontend`: passed.
- `npm run deploy:preprod`: settings, vault NFT, permissions, and fund transactions confirmed. `deployments/preprod.json` has the values.
- Live `/api/health`: preprod, USDM, API online.
- Live read of the judge vault: active, 20 tUSDM, 33.5 ADA.
- Live judge page and overview: rendered in headless Chrome with no console exceptions.
- The live activity endpoint returned the 20 tUSDM funding row.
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
