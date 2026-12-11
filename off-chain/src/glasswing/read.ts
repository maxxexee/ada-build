import { deserializeAddress, deserializeDatum, type UTxO } from "@meshsdk/core";

import type { ChainProvider } from "../node.js";
import { WALLET_TOKEN_NAME } from "./protocol.js";

/**
 * Reading a vault from chain, by address only. The NFT unit comes from the
 * address credential, so this works for vaults this instance never created.
 * The policy state is the only spender whose data is a tuple of ints, which is
 * how the policy spender is identified without knowing the parameters. Vaults
 * created before the settlement fee carry two ints instead of three.
 */

export type SpenderEntry = { scriptHash: string; data: unknown };

export type VaultChainState = {
  utxo: UTxO;
  nftUnit: string;
  spenders: SpenderEntry[];
  period: { period: number; accSpend: number; accFee: number } | null;
  lovelace: bigint;
  asset: bigint;
};

type DecodedData = {
  constructor?: unknown;
  fields?: Array<{ map?: Array<{ k?: { bytes?: string }; v?: DecodedData }> }>;
  int?: unknown;
};

function intOf(value: unknown): number | null {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.trim() !== "") return Number(value);
  return null;
}

function asPeriodState(data: DecodedData | undefined): number[] | null {
  if (data === undefined || data === null) return null;
  const ctor = intOf(data.constructor);
  if (ctor !== 0) return null;
  const fields = data.fields;
  if (!Array.isArray(fields) || (fields.length !== 2 && fields.length !== 3)) {
    return null;
  }
  const period = intOf((fields[0] as DecodedData | undefined)?.int);
  const accSpend = intOf((fields[1] as DecodedData | undefined)?.int);
  const accFee = intOf((fields[2] as DecodedData | undefined)?.int) ?? 0;
  if (period === null || accSpend === null) return null;
  return [period, accSpend, accFee];
}

/**
 * yaci-store reports both `inline_datum` and `data_hash` on script outputs, and
 * the hash can be stale after an inline datum update. The hash is redundant for
 * an inline datum, so drop it before a builder computes the script data.
 */
export function withInlineDatum(utxo: UTxO): UTxO {
  if (!utxo.output.plutusData) return utxo;
  const output = { ...utxo.output } as UTxO["output"] & { dataHash?: string };
  delete output.dataHash;
  return { ...utxo, output };
}

export function nftUnitFor(address: string): string {
  const { scriptHash } = deserializeAddress(address);
  if (!scriptHash) throw new Error("not_script_address");
  return scriptHash + WALLET_TOKEN_NAME;
}

export function assetQuantity(utxo: UTxO, unit: string): bigint {
  const entry = utxo.output.amount.find((asset) => asset.unit === unit);
  return BigInt(entry?.quantity ?? "0");
}

export function lovelaceQuantity(utxo: UTxO): bigint {
  return assetQuantity(utxo, "lovelace");
}

export async function readVaultChain(
  provider: ChainProvider,
  address: string,
  assetUnit: string,
): Promise<VaultChainState | null> {
  const nftUnit = nftUnitFor(address);
  const utxos = await provider.fetchAddressUTxOs(address);
  const utxo = utxos.find((candidate) =>
    candidate.output.amount.some((asset) => asset.unit === nftUnit),
  );
  if (!utxo) return null;

  const decoded = utxo.output.plutusData
    ? (deserializeDatum(utxo.output.plutusData) as DecodedData)
    : undefined;
  const pairs = decoded?.fields?.[0]?.map ?? [];
  const spenders: SpenderEntry[] = pairs
    .filter((pair) => typeof pair.k?.bytes === "string")
    .map((pair) => ({
      scriptHash: pair.k?.bytes as string,
      data: pair.v,
    }));

  let period: VaultChainState["period"] = null;
  for (const spender of spenders) {
    const state = asPeriodState(spender.data as DecodedData);
    if (state) {
      period = { period: state[0], accSpend: state[1], accFee: state[2] };
      break;
    }
  }

  return {
    utxo: withInlineDatum(utxo),
    nftUnit,
    spenders,
    period,
    lovelace: lovelaceQuantity(utxo),
    asset: assetQuantity(utxo, assetUnit),
  };
}

/** The settings UTxO a vault spend needs as a reference input. */
export async function readSettingsUtxo(
  provider: ChainProvider,
  settingsAddress: string,
  settingsUnit: string,
): Promise<UTxO | null> {
  const utxos = await provider.fetchAddressUTxOs(settingsAddress);
  const found = utxos.find((utxo) =>
    utxo.output.amount.some((asset) => asset.unit === settingsUnit),
  );
  return found ? withInlineDatum(found) : null;
}

/** Poll until the vault NFT reappears in an output of `txHash`. */
export async function waitForVaultTx(
  provider: ChainProvider,
  address: string,
  unit: string,
  txHash: string,
  timeoutMs = 120_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const utxos = await provider.fetchAddressUTxOs(address);
    if (
      utxos.some(
        (utxo) =>
          utxo.input.txHash === txHash &&
          utxo.output.amount.some((asset) => asset.unit === unit),
      )
    ) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return false;
}
