import { Address } from "@emurgo/cardano-serialization-lib-browser";
import { hexToBytes } from "@noble/hashes/utils.js";

/**
 * A minimal CIP-30 client. The admin key never leaves the wallet extension:
 * the dashboard asks it to sign the CBOR the API built.
 */

export type WalletOption = { id: string; name: string; icon: string };

export type WalletConnection = {
  address: string;
  networkId: number;
  signTx: (cbor: string) => Promise<string>;
};

type Cip30Api = {
  getNetworkId: () => Promise<number>;
  getUsedAddresses: () => Promise<string[]>;
  getUnusedAddresses: () => Promise<string[]>;
  signTx: (tx: string, partialSign?: boolean) => Promise<string>;
};

type InjectedWallet = {
  name: string;
  icon: string;
  apiVersion: string;
  enable: () => Promise<Cip30Api>;
};

declare global {
  interface Window {
    cardano?: Record<string, InjectedWallet | undefined>;
  }
}

export class WalletError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WalletError";
  }
}

/** Testnet only: the API rejects mainnet drafts, and so does this client. */
const TESTNET_ID = 0;

export function walletOptions(): WalletOption[] {
  const injected = window.cardano ?? {};
  return Object.entries(injected)
    .filter((entry): entry is [string, InjectedWallet] => {
      const wallet = entry[1];
      return Boolean(wallet && typeof wallet.enable === "function");
    })
    .map(([id, wallet]) => ({ id, name: wallet.name, icon: wallet.icon }));
}

function firstAddress(addresses: string[]): string | null {
  const encoded = addresses.find((value) => value.trim() !== "");
  if (!encoded) return null;
  return Address.from_bytes(hexToBytes(encoded.replace(/^0x/, ""))).to_bech32();
}

/** The hash the API compares against the vault's recorded admin. */
export function keyHashOf(address: string): string {
  const hash = Address.from_bech32(address).payment_cred()?.to_keyhash();
  if (!hash) throw new WalletError("The connected wallet is not a key address");
  return hash.to_hex();
}

export async function connectWallet(id: string): Promise<WalletConnection> {
  const injected = window.cardano?.[id];
  if (!injected) {
    throw new WalletError("That wallet is no longer installed in this browser");
  }
  const api = await injected.enable();
  const networkId = await api.getNetworkId();
  if (networkId !== TESTNET_ID) {
    throw new WalletError("Switch the wallet to a test network, then connect again");
  }
  const used = await api.getUsedAddresses();
  const address = firstAddress(used.length > 0 ? used : await api.getUnusedAddresses());
  if (!address) {
    throw new WalletError("The wallet has no address yet. Create one in the extension.");
  }
  return {
    address,
    networkId,
    signTx: (cbor) => api.signTx(cbor, true),
  };
}
