import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { DraftJson } from "./drafts.js";

/**
 * Vaults created through this instance. The chain is the source of truth for
 * money and spend state; this index only remembers the policy parameters, which
 * are compiled into the scripts and cannot be read back from a vault address.
 */

export type StoredVault = {
  address: string;
  nftUnit: string;
  draft: DraftJson;
  createdAt: string;
};

/**
 * The index holds policy parameters, which cannot be read back from a vault
 * address. GLASSWING_DATA_DIR keeps it on a mounted volume in a deployment;
 * the default stays beside the running process for local use.
 */
const DATA_DIR =
  (process.env.GLASSWING_DATA_DIR ?? "").trim() || join(process.cwd(), ".data");
const INDEX_PATH = join(DATA_DIR, "vaults.json");

function readIndex(): StoredVault[] {
  if (!existsSync(INDEX_PATH)) return [];
  try {
    const parsed = JSON.parse(readFileSync(INDEX_PATH, "utf8"));
    return Array.isArray(parsed) ? (parsed as StoredVault[]) : [];
  } catch (error) {
    console.error(
      `[store] ignoring unreadable index: ${error instanceof Error ? error.message : error}`,
    );
    return [];
  }
}

function writeIndex(vaults: StoredVault[]): void {
  mkdirSync(dirname(INDEX_PATH), { recursive: true });
  const temporary = `${INDEX_PATH}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(vaults, null, 2)}\n`, "utf8");
  renameSync(temporary, INDEX_PATH);
}

export function listVaults(): StoredVault[] {
  return readIndex();
}

export function findVault(address: string): StoredVault | null {
  return readIndex().find((vault) => vault.address === address) ?? null;
}

/**
 * Record a vault by address. A retried wallet step can pick a new seed and
 * therefore a new address, so an older entry from the same settings seed is
 * dropped rather than left behind.
 */
export function upsertVault(vault: StoredVault): void {
  const settingsSeed = vault.draft.seeds.settings.txHash;
  const kept = readIndex().filter(
    (existing) =>
      existing.address !== vault.address &&
      existing.draft.seeds.settings.txHash !== settingsSeed,
  );
  writeIndex([...kept, vault]);
}
