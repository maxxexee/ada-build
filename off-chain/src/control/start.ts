import { startControlServer } from "./server.js";
import { startRuntime, stopRuntime } from "./runtime.js";

async function main(): Promise<void> {
  const runtime = await startRuntime();
  const server = startControlServer(runtime);

  const shutdown = async (): Promise<void> => {
    server.close();
    await stopRuntime(runtime);
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
