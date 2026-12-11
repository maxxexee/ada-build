import { createChain } from "../app/chain.js";
import { loadAppEnv } from "../app/env.js";
import { startControlServer } from "./server.js";

async function main(): Promise<void> {
  const env = loadAppEnv();
  const chain = await createChain(env);
  const server = startControlServer(env, chain);

  const shutdown = (): void => {
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
