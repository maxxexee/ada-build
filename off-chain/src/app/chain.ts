import { BlockfrostProvider, type NetworkInput } from "@meshsdk/core";

import type { ChainProvider, GiftCardEnv } from "../node.js";
import { resolveNetwork } from "../node.js";
import type { AppEnv } from "./env.js";

/** A chain connection with no signing key: reads, builds and submits only. */

export type AppChain = {
  provider: ChainProvider;
  network: NetworkInput;
  env: AppEnv;
};

function createProvider(env: AppEnv): ChainProvider {
  if (env.provider.kind === "hosted") {
    // A project id selects Blockfrost's hosted API and its network header.
    return new BlockfrostProvider(env.provider.projectId);
  }
  return new BlockfrostProvider(env.provider.url);
}

/**
 * `resolveNetwork` only consults the provider kind, so a devnet is described
 * with the same seam the rest of the project uses. A public network is returned
 * by name and needs no chain call.
 */
function networkSeam(env: AppEnv, provider: ChainProvider): GiftCardEnv {
  return {
    network: env.network === "devnet" ? "preview" : env.network,
    networkId: env.networkId,
    provider:
      env.provider.kind === "custom"
        ? { kind: "yaci", url: env.provider.url }
        : { kind: "blockfrost", url: env.restUrl },
    mnemonic: [],
  } as GiftCardEnv;
}

export async function createChain(env: AppEnv): Promise<AppChain> {
  const provider = createProvider(env);
  const network = await resolveNetwork(networkSeam(env, provider), provider);
  return { provider, network, env };
}
