import {
  BaseAddress,
  Bip32PrivateKey,
  Credential,
  Transaction,
  TransactionHash,
  Vkeywitnesses,
  make_vkey_witness,
} from "@emurgo/cardano-serialization-lib-browser";
import { blake2b } from "@noble/hashes/blake2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { generateMnemonic, mnemonicToEntropy, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

/**
 * The agent key lives in the browser. The API builds the spend, this module
 * signs it, and the merchant settles it. The phrase is never sent anywhere.
 */

const HARDENED = 0x80_00_00_00;
const CIP1852_PURPOSE = 1852;
const CARDANO_COIN_TYPE = 1815;
const TESTNET_ID = 0;
const PAYMENT_ROLE = 0;
const STAKE_ROLE = 2;

export type Agent = {
  address: string;
  keyHash: string;
  phrase: string;
  signTx: (cborHex: string) => string;
};

export function newAgentPhrase(): string {
  return generateMnemonic(wordlist, 256);
}

function normalise(phrase: string): string {
  return phrase.trim().toLowerCase().split(/\s+/).join(" ");
}

/** Load a phrase, refusing a key that is not the vault's recorded agent. */
export function loadAgentFor(phrase: string, expectedKeyHash: string | null): Agent {
  const agent = loadAgent(phrase);
  if (expectedKeyHash && agent.keyHash !== expectedKeyHash) {
    throw new Error("That phrase does not belong to this vault's agent key");
  }
  return agent;
}

export function loadAgent(phrase: string): Agent {
  const clean = normalise(phrase);
  if (!validateMnemonic(clean, wordlist)) {
    throw new Error("That is not a valid 24 word recovery phrase");
  }
  const root = Bip32PrivateKey.from_bip39_entropy(
    mnemonicToEntropy(clean, wordlist),
    new Uint8Array(),
  );
  const account = root
    .derive(CIP1852_PURPOSE + HARDENED)
    .derive(CARDANO_COIN_TYPE + HARDENED)
    .derive(HARDENED);
  const payment = account.derive(PAYMENT_ROLE).derive(0);
  const stake = account.derive(STAKE_ROLE).derive(0);
  const address = BaseAddress.new(
    TESTNET_ID,
    Credential.from_keyhash(payment.to_public().to_raw_key().hash()),
    Credential.from_keyhash(stake.to_public().to_raw_key().hash()),
  )
    .to_address()
    .to_bech32();
  const privateKey = payment.to_raw_key();

  return {
    address,
    keyHash: privateKey.to_public().hash().to_hex(),
    phrase: clean,
    signTx: (cborHex) => {
      const tx = Transaction.from_bytes(hexToBytes(cborHex));
      const bodyHash = TransactionHash.from_bytes(
        blake2b(tx.body().to_bytes(), { dkLen: 32 }),
      );
      const witnesses = tx.witness_set();
      const keys = witnesses.vkeys() ?? Vkeywitnesses.new();
      keys.add(make_vkey_witness(bodyHash, privateKey));
      witnesses.set_vkeys(keys);
      const signed = Transaction.new(tx.body(), witnesses, tx.auxiliary_data());
      return bytesToHex(signed.to_bytes());
    },
  };
}
