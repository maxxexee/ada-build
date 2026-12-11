import type { Health } from "../api/types.js";
import { shortAddress } from "../lib/format.js";
import { Notice } from "../ui/Notice.js";
import { useWallet } from "../wallet/context.js";
import { AgentStep } from "./create/AgentStep.js";
import { PolicyStep } from "./create/PolicyStep.js";
import { SignStep } from "./create/SignStep.js";
import { useCreateWizard } from "./create/useCreateWizard.js";

const STEPS = [
  { key: "policy", label: "Policy and allowlist" },
  { key: "agent", label: "Agent key" },
  { key: "sign", label: "Four signatures" },
] as const;

function Stepper({ stage }: { stage: "policy" | "agent" | "sign" }) {
  const current = STEPS.findIndex((step) => step.key === stage);
  return (
    <div className="stepper">
      {STEPS.map((step, index) => (
        <div
          key={step.key}
          className={`stepper-step ${index === current ? "active" : ""} ${
            index < current ? "done" : ""
          }`}
        >
          <b>{index + 1}</b>
          {step.label}
        </div>
      ))}
    </div>
  );
}

export function CreatePage({ health }: { health: Health | null }) {
  const wallet = useWallet();
  const wizard = useCreateWizard(wallet.address, wallet.sign);

  return (
    <div className="page narrow">
      <header className="page-head">
        <div>
          <div className="eyebrow">New vault</div>
          <h1>Set the limits once.</h1>
          <p className="lede">
            The ledger enforces them on every payment after that. Your wallet
            signs; the server never holds a key.
          </p>
        </div>
      </header>

      <Stepper stage={wizard.stage} />

      {wallet.address ? (
        <p className="wallet-line">
          Admin{" "}
          <span className="chip">
            <span className="status-dot" />
            <span className="mono">{shortAddress(wallet.address, 14, 8)}</span>
          </span>
          {wallet.name ? <span className="muted"> via {wallet.name}</span> : null}
        </p>
      ) : (
        <Notice kind="info" title="Connect your admin wallet">
          The admin wallet creates the vault and is the only key that can close
          it. Use the connect button in the status bar.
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

      {health && health.network !== "preprod" ? (
        <p className="hint">
          This instance reads {health.network}. A vault created here belongs to
          that chain, not to the preprod addresses in the README.
        </p>
      ) : null}
    </div>
  );
}
