import {
  BlockfrostProvider,
  MeshWallet,
  TxBuilder,
  applyParamsToScript,
  mint,
  output,
  resolveNativeScriptHash,
  resolvePaymentKeyHash,
  resolveScriptHash,
  type Asset,
  type BuiltTx,
  type NetworkInput,
  type PartEntry,
  type PlutusScript,
  type UTxO,
} from "@meshsdk/core";
import {
  SETTINGS_TOKEN_NAME,
  feeCapScript,
  fullRecipientAllowListScript,
  launchParts,
  settingsScript,
  settingsScriptAddress,
  slotStart,
  smartWalletScript,
  smartWalletScriptAddress,
  spendingPeriodStateToData,
  walletConfigToData,
  walletDepositParts,
  walletCloseParts,
  walletMintParts,
  walletSpendParts,
  walletUpdatePermissionsParts,
  type SettingsDatum,
  type WalletDatum,
} from "@contracts-library/meshjs";

import { bundledBlueprint, findValidator } from "../contract.js";
import {
  loadEnv,
  resolveNetwork,
  type ChainProvider,
} from "../node.js";

/**
 * Glasswing vault operations on a live chain: deploy the ContractsLibrary smart
 * wallet with the Glasswing policy, fund it, and spend from it. The policy is
 * the on-chain authority; the helpers here only build what the ledger will
 * accept.
 */

export type ChainContext = {
  provider: ChainProvider;
  faucet: ChainProvider;
  network: NetworkInput;
  wallet: MeshWallet;
  builder: TxBuilder;
  address: string;
  keyHash: string;
  adminUrl?: string;
  /** Wallet inputs already spent, which the indexer may still report. */
  spentWalletInputs: Set<string>;
  /** Rebuild the payer wallet so its UTxO view is not stale. */
  reloadWallet: () => Promise<void>;
};

export type VaultConfig = {
  /** USDM policy id, hex. */
  assetPolicy: string;
  /** USDM asset name, hex. */
  assetName: string;
  perPaymentMax: bigint;
  periodMax: bigint;
  intervalMs: number;
  /** Addresses allowed to receive funds, besides the vault itself. */
  allowlist: string[];
  feeCapLovelace: number;
};

export type Vault = {
  script: PlutusScript;
  address: string;
  nftUnit: string;
  settingsUtxo: UTxO;
  utxo: UTxO;
  datum: WalletDatum;
  policy: PlutusScript;
  policyHash: string;
  spenders: PlutusScript[];
  config: VaultConfig;
};

export type Payment = {
  txHash: string;
  utxo: UTxO;
  datum: WalletDatum;
};

export type BuiltPayment = {
  built: BuiltTx;
  tx: string;
  txHash: string;
  nonce: string;
  datum: WalletDatum;
  selectedInputs: { txHash: string; outputIndex: number }[];
};

export type PeriodState = { period: number; accSpend: number };

const WALLET_TOKEN_NAME = "474c41535357494e47"; // hex "GLASSWING"
const NETWORK_ID = 0;
const MIN_ADA = 5_000_000n;
const PAYOUT_ADA = 2_000_000n;
const VAULT_CHANGE_ADA = 1_500_000n;

function lovelaceOf(utxo: UTxO): bigint {
  const entry = utxo.output.amount.find((a) => a.unit === "lovelace");
  return BigInt(entry?.quantity ?? "0");
}

function unitOf(config: VaultConfig): string {
  return config.assetPolicy + config.assetName;
}

/**
 * yaci-store reports both `inline_datum` and `data_hash` on script outputs;
 * Mesh rejects the pair when the hash is stale. For an inline datum the hash is
 * redundant, so drop it before the builder sees the UTxO.
 */
function withInlineDatum(utxo: UTxO): UTxO {
  if (!utxo.output.plutusData) return utxo;
  const output = { ...utxo.output } as UTxO["output"] & { dataHash?: string };
  delete output.dataHash;
  return { ...utxo, output };
}

async function pickSeed(
  provider: ChainProvider,
  address: string,
): Promise<UTxO> {
  const utxos = await provider.fetchAddressUTxOs(address);
  const seed = utxos
    .filter(
      (u) =>
        u.output.amount.every((a) => a.unit === "lovelace") &&
        lovelaceOf(u) >= MIN_ADA,
    )
    .sort((a, b) => (lovelaceOf(a) < lovelaceOf(b) ? -1 : 1))[0];
  if (!seed) throw new Error("No pure ADA UTxO large enough for a seed");
  return seed;
}

export async function waitForAddressTx(
  provider: ChainProvider,
  address: string,
  txHash: string,
  timeoutMs = 20_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const utxos = await provider.fetchAddressUTxOs(address);
    if (utxos.some((utxo) => utxo.input.txHash === txHash)) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

/** Remember the wallet inputs a confirmed transaction spent. */
export function markWalletSpent(
  ctx: ChainContext,
  inputs: { txHash: string; outputIndex: number }[],
): void {
  for (const input of inputs) {
    ctx.spentWalletInputs.add(`${input.txHash}#${input.outputIndex}`);
  }
}

async function waitForUtxo(
  provider: ChainProvider,
  address: string,
  unit: string,
  expectedTxHash?: string,
): Promise<UTxO> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const utxos = await provider.fetchAddressUTxOs(address);
    const found = utxos.find(
      (u) =>
        u.output.amount.some((a) => a.unit === unit) &&
        (expectedTxHash === undefined || u.input.txHash === expectedTxHash),
    );
    if (found) return withInlineDatum(found);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error(`Timed out waiting for ${unit} at ${address}`);
}

export async function createChainContext(): Promise<ChainContext> {
  const loaded = loadEnv();
  if (!loaded.ok) {
    throw new Error(`Missing configuration: ${loaded.missing.join(", ")}`);
  }
  const env = loaded.env;
  // Mesh's YaciProvider targets an older yaci-store route, so the devnet is
  // reached through its Blockfrost-compatible API instead.
  const provider = new BlockfrostProvider(env.provider.url);
  const network = await resolveNetwork(env, provider);
  const buildWallet = async (): Promise<MeshWallet> => {
    const next = new MeshWallet({
      networkId: env.networkId,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words: env.mnemonic },
    });
    await next.init();
    return next;
  };
  const wallet = await buildWallet();
  const address = await wallet.getChangeAddress();
  const builder = new TxBuilder({ network, provider });
  const adminUrl =
    env.provider.kind === "yaci" ? env.provider.adminUrl : undefined;
  const ctx: ChainContext = {
    provider,
    faucet: provider,
    network,
    wallet,
    builder,
    address,
    keyHash: resolvePaymentKeyHash(address),
    adminUrl,
    spentWalletInputs: new Set<string>(),
    reloadWallet: async () => {
      ctx.wallet = await buildWallet();
    },
  };
  return ctx;
}

export async function topUp(ctx: ChainContext, ada = "10000"): Promise<void> {
  if (!ctx.adminUrl) return;
  const response = await fetch(
    `${ctx.adminUrl}/local-cluster/api/addresses/topup`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: ctx.address, adaAmount: Number(ada) }),
    },
  );
  if (!response.ok) {
    throw new Error(`Faucet failed: HTTP ${response.status}`);
  }
}

async function submit(
  ctx: ChainContext,
  parts: PartEntry[],
  label: string,
): Promise<string> {
  const built = await ctx.builder.build(parts, { payer: ctx.wallet });
  await built.sign();
  await built.submit();
  console.log(`[${label}] ${built.txHash}`);
  return built.txHash;
}

/** Mint a test asset under a one-signature native policy. */
export async function mintTestAsset(
  ctx: ChainContext,
  nameHex: string,
  amount: bigint,
): Promise<{ policy: string; nameHex: string; unit: string }> {
  const nativeScript = { type: "sig" as const, keyHash: ctx.keyHash };
  const policy = resolveNativeScriptHash(nativeScript);
  const unit = policy + nameHex;
  await submit(
    ctx,
    [
      mint.native({ script: nativeScript, assets: { [nameHex]: amount } }),
      output({
        address: ctx.address,
        value: { lovelace: 2_000_000n, [unit]: amount },
      }),
    ],
    "asset.mint",
  );
  return { policy, nameHex, unit };
}

function glasswingScript(
  walletHash: string,
  config: VaultConfig,
): PlutusScript {
  if (bundledBlueprint === null) {
    throw new Error("No blueprint bundled. Run the on-chain build first.");
  }
  const code = findValidator(bundledBlueprint, "glasswing_policy.withdraw");
  const params: object[] = [
    { constructor: 1, fields: [{ bytes: walletHash }] },
    { bytes: WALLET_TOKEN_NAME },
    { bytes: config.assetPolicy },
    { bytes: config.assetName },
    { int: Number(config.perPaymentMax) },
    { int: Number(config.periodMax) },
    { int: config.intervalMs },
  ];
  return {
    code: applyParamsToScript(code, params, "JSON"),
    version: "V3",
  };
}

export async function deployVault(
  ctx: ChainContext,
  config: VaultConfig,
  deposit: bigint,
): Promise<Vault> {
  const settingsSeed = await pickSeed(ctx.provider, ctx.address);
  const settingsParams = {
    seedUtxo: settingsSeed.input,
    proposeAuth: { kind: "key" as const, hash: ctx.keyHash },
    applyAuth: { kind: "key" as const, hash: ctx.keyHash },
    applyDelay: 60_000,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  };
  const settings = settingsScript(settingsParams);
  const settingsAddress = settingsScriptAddress(settings, NETWORK_ID);
  const settingsPolicy = resolveScriptHash(settings.code, settings.version);
  const settingsUnit = settingsPolicy + SETTINGS_TOKEN_NAME;
  const settingsDatum: SettingsDatum = {
    current: walletConfigToData({ members: [ctx.keyHash], threshold: 1 }),
    next: null,
    nextApply: null,
  };
  const settingsTx = await submit(
    ctx,
    launchParts({
      script: settings,
      seedUtxo: settingsSeed,
      datum: settingsDatum,
      applyAuth: { kind: "key", hash: ctx.keyHash },
      networkId: NETWORK_ID,
    }),
    "vault.settings",
  );
  const settingsUtxo = await waitForUtxo(
    ctx.provider,
    settingsAddress,
    settingsUnit,
    settingsTx,
  );

  const walletSeed = await pickSeed(ctx.provider, ctx.address);
  const walletParams = {
    seedUtxo: walletSeed.input,
    settingsPolicy,
    settingsTokenName: SETTINGS_TOKEN_NAME,
    walletTokenName: WALLET_TOKEN_NAME,
    admin: { kind: "key" as const, hash: ctx.keyHash },
  };
  const script = smartWalletScript(walletParams);
  const address = smartWalletScriptAddress(script, NETWORK_ID);
  const walletHash = resolveScriptHash(script.code, script.version);
  const nftUnit = walletHash + WALLET_TOKEN_NAME;

  const policy = glasswingScript(walletHash, config);
  const policyHash = resolveScriptHash(policy.code, policy.version);
  const allowlist = fullRecipientAllowListScript({
    wallet: { kind: "script", hash: walletHash },
    walletTokenName: WALLET_TOKEN_NAME,
    allowed: config.allowlist,
  });
  const feeCap = feeCapScript({
    wallet: { kind: "script", hash: walletHash },
    walletTokenName: WALLET_TOKEN_NAME,
    maxFee: config.feeCapLovelace,
  });
  const allowHash = resolveScriptHash(allowlist.code, allowlist.version);
  const feeHash = resolveScriptHash(feeCap.code, feeCap.version);

  const datum: WalletDatum = {
    spenders: [
      {
        scriptHash: policyHash,
        data: spendingPeriodStateToData({ period: 0, accSpend: 0 }),
      },
      { scriptHash: allowHash, data: 0 },
      { scriptHash: feeHash, data: 0 },
    ],
    depositors: [],
  };

  // The reference mint value (1.5 ADA) cannot cover a datum with three
  // spenders, so mint empty and install the permissions with an ADA top-up.
  const emptyDatum: WalletDatum = { spenders: [], depositors: [] };
  const mintTx = await submit(
    ctx,
    walletMintParts({
      script,
      walletTokenName: WALLET_TOKEN_NAME,
      seedUtxo: walletSeed,
      datum: emptyDatum,
      admin: { kind: "key", hash: ctx.keyHash },
      registerScripts: [],
      networkId: NETWORK_ID,
    }),
    "vault.mint",
  );
  let utxo = await waitForUtxo(ctx.provider, address, nftUnit, mintTx);

  const updateTx = await submit(
    ctx,
    walletUpdatePermissionsParts({
      script,
      walletUtxo: utxo,
      newDatum: datum,
      admin: { kind: "key", hash: ctx.keyHash },
      registerScripts: [policy, allowlist, feeCap],
      topUpLovelace: 2_000_000n,
    }),
    "vault.permissions",
  );
  utxo = await waitForUtxo(ctx.provider, address, nftUnit, updateTx);

  const depositTx = await submit(
    ctx,
    walletDepositParts({
      script,
      walletUtxo: utxo,
      datum,
      deposit: [
        { unit: "lovelace", quantity: "30000000" },
        { unit: unitOf(config), quantity: deposit.toString() },
      ],
    }),
    "vault.deposit",
  );
  utxo = await waitForUtxo(ctx.provider, address, nftUnit, depositTx);

  return {
    script,
    address,
    nftUnit,
    settingsUtxo,
    utxo,
    datum,
    policy,
    policyHash,
    spenders: [policy, allowlist, feeCap],
    config,
  };
}

export function readPeriodState(
  datum: WalletDatum,
  policyHash: string,
): PeriodState {
  const entry = datum.spenders.find((s) => s.scriptHash === policyHash);
  if (!entry) throw new Error("Policy state missing from the vault datum");
  const data = entry.data as { alternative: number; fields: [number, number] };
  if (data.alternative !== 0) throw new Error("Unexpected policy state shape");
  return { period: Number(data.fields[0]), accSpend: Number(data.fields[1]) };
}

function withPeriodState(
  datum: WalletDatum,
  policyHash: string,
  state: PeriodState,
): WalletDatum {
  return {
    ...datum,
    spenders: datum.spenders.map((s) =>
      s.scriptHash === policyHash
        ? { ...s, data: spendingPeriodStateToData(state) }
        : s,
    ),
  };
}

function subtractAssets(assets: Asset[], payout: Asset[]): Asset[] {
  const remaining = new Map(assets.map((a) => [a.unit, BigInt(a.quantity)]));
  for (const asset of payout) {
    const current = remaining.get(asset.unit) ?? 0n;
    const next = current - BigInt(asset.quantity);
    if (next < 0n) throw new Error(`Vault lacks ${asset.unit}`);
    remaining.set(asset.unit, next);
  }
  const result = [...remaining.entries()]
    .filter(([, quantity]) => quantity > 0n)
    .map(([unit, quantity]) => ({ unit, quantity: quantity.toString() }));
  const lovelace = BigInt(remaining.get("lovelace") ?? 0n);
  if (lovelace < VAULT_CHANGE_ADA) {
    throw new Error("Vault change would fall below min ADA");
  }
  return result;
}

/**
 * Build and sign one policy-bound payment without broadcasting it. The
 * returned `nonce` is the vault UTxO the transaction consumes, which also
 * serves as the x402 replay guard. Throws when the policy script rejects the
 * payment, so no transaction exists to submit.
 */
export async function buildPayment(
  ctx: ChainContext,
  vault: Vault,
  options: { payTo: string; amount: bigint },
): Promise<BuiltPayment> {
  const current = readPeriodState(vault.datum, vault.policyHash);
  const builder = new TxBuilder({ network: ctx.network, provider: ctx.provider });
  const lower = slotStart(builder, Date.now());
  const period = (Math.floor(lower / vault.config.intervalMs) + 1) * vault.config.intervalMs;
  const validUntil = Math.min(period - 1, lower + 120_000);
  if (validUntil <= lower) throw new Error("Too close to the period boundary");

  const nextState: PeriodState = {
    period,
    accSpend:
      current.period === period
        ? current.accSpend + Number(options.amount)
        : Number(options.amount),
  };
  const nextDatum = withPeriodState(vault.datum, vault.policyHash, nextState);

  const payout: Asset[] = [
    { unit: "lovelace", quantity: PAYOUT_ADA.toString() },
    { unit: unitOf(vault.config), quantity: options.amount.toString() },
  ];
  const change = subtractAssets(vault.utxo.output.amount, payout);

  const parts = walletSpendParts({
    script: vault.script,
    walletUtxo: vault.utxo,
    settingsUtxo: vault.settingsUtxo,
    datum: nextDatum,
    payoutAddress: options.payTo,
    payoutAmount: payout,
    changeAmount: change,
    signers: [ctx.keyHash],
    spenderScripts: vault.spenders,
    validFrom: lower,
    validUntil,
  });

  const snapshot = await builder.readPayer(ctx.wallet);
  const payer = {
    ...snapshot,
    utxos: snapshot.utxos.filter(
      (utxo) =>
        !ctx.spentWalletInputs.has(`${utxo.txHash}#${utxo.outputIndex}`),
    ),
  };
  const built = await builder.build(parts, { payer });
  await built.sign({ signers: ctx.wallet });
  return {
    built,
    tx: built.signedTx ?? built.tx,
    txHash: built.txHash,
    nonce: `${vault.utxo.input.txHash}#${vault.utxo.input.outputIndex}`,
    datum: nextDatum,
    selectedInputs: built.selectedInputs.map((input) => ({
      txHash: input.txHash,
      outputIndex: input.outputIndex,
    })),
  };
}

/** Build, sign and submit one payment, then wait for the new vault UTxO. */
export async function pay(
  ctx: ChainContext,
  vault: Vault,
  options: { payTo: string; amount: bigint },
): Promise<Payment> {
  const built = await buildPayment(ctx, vault, options);
  await built.built.submit();
  markWalletSpent(ctx, built.selectedInputs);
  console.log(`[vault.pay] ${built.txHash}`);
  const utxo = await waitForUtxo(
    ctx.provider,
    vault.address,
    vault.nftUnit,
    built.txHash,
  );
  await waitForAddressTx(ctx.provider, ctx.address, built.txHash);
  await ctx.reloadWallet();
  return { txHash: built.txHash, utxo, datum: built.datum };
}

/** Close the vault: burn the NFT, release the funds, unregister spenders. */
export async function revokeVault(
  ctx: ChainContext,
  vault: Vault,
): Promise<string> {
  return submit(
    ctx,
    walletCloseParts({
      script: vault.script,
      walletTokenName: WALLET_TOKEN_NAME,
      walletUtxo: vault.utxo,
      admin: { kind: "key", hash: ctx.keyHash },
      deregisterScripts: vault.spenders,
    }),
    "vault.close",
  );
}

/** Refresh the vault after someone else broadcast `txHash`. */
export async function refreshVault(
  ctx: ChainContext,
  vault: Vault,
  txHash: string,
  datum: WalletDatum = vault.datum,
): Promise<Vault> {
  const utxo = await waitForUtxo(
    ctx.provider,
    vault.address,
    vault.nftUnit,
    txHash,
  );
  return { ...vault, utxo, datum };
}
