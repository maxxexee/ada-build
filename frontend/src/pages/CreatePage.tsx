import type { Health } from "../api/types.js";
import { shortAddress } from "../lib/format.js";
import { Notice } from "../ui/Notice.js";
import { useWallet } from "../wallet/context.js";
import { AgentStep } from "./create/AgentStep.js";
import { PolicyStep } from "./create/PolicyStep.js";
import { SignStep } from "./create/SignStep.js";
import { useCreateWizard } from "./create/useCreateWizard.js";

export function CreatePage({ health }: { health: Health | null }) {
  const wallet = useWallet();
  const wizard = useCreateWizard(wallet.address, wallet.sign);
  const networkMismatch = health !== null && health.network !== "preprod";

  return (
    <div className="page narrow">
      <header className="page-head">
        <div>
          <h1>New vault</h1>
          <p className="lede">
            Set the limits once. The ledger enforces them on every payment after
            that. Your wallet signs; the server never holds a key.
          </p>
        </div>
      </header>

      {networkMismatch ? (
        <Notice kind="info">
          This instance is on {health.network}. The addresses in the README are
          preprod; drafts created here belong to the connected chain.
        </Notice>
      ) : null}

      {wallet.address ? (
        <p className="wallet-line">
          Admin <span className="mono">{shortAddress(wallet.address, 14, 8)}</span>
          {wallet.name ? <span className="muted"> via {wallet.name}</span> : null}
        </p>
      ) : (
        <Notice kind="info" title="Connect your admin wallet">
          The admin wallet creates the vault and is the only key that can close
          it. Use the connect button in the top bar.
        </Notice>
      )}

      {wizard.failure && wizard.stage !== "sign" ? (
        <Notice kind="error" title="Could not start the wizard">
          {wizard.failure}
        </Notice>
      ) : null}

      {wizard.stage === "policy" ? (
        <PolicyStep
          form={wizard.form}
          onChange={wizard.setForm}
          onNext={() => wizard.setStage("agent")}
          disabled={wallet.address === null}
        />
      ) : null}

      {wizard.stage === "agent" ? (
        <AgentStep
          phrase={wizard.phrase}
          adminAddress={wallet.address ?? ""}
          onChange={wizard.setPhrase}
          onNext={wizard.start}
          onBack={() => wizard.setStage("policy")}
        />
      ) : null}

      {wizard.stage === "sign" ? (
        <SignStep
          progress={wizard.progress}
          failure={wizard.failure}
          busy={wizard.busy}
          vaultAddress={wizard.vaultAddress}
          onRetry={wizard.retry}
          onRestart={wizard.restart}
        />
      ) : null}
    </div>
  );
}
