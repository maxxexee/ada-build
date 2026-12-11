import { CREATE_STEPS, type StepStatus } from "./steps.js";
import { Notice } from "../../ui/Notice.js";

type SignStepProps = {
  progress: StepStatus[];
  failure: string | null;
  busy: boolean;
  vaultAddress: string | null;
  onRetry: () => void;
  onRestart: () => void;
};

const LABEL: Record<StepStatus, string> = {
  waiting: "queued",
  active: "in your wallet",
  done: "confirmed",
  error: "stopped",
};

export function SignStep({
  progress,
  failure,
  busy,
  vaultAddress,
  onRetry,
  onRestart,
}: SignStepProps) {
  const failed = progress.some((status) => status === "error");

  return (
    <section className="card">
      <h2 className="card-title">Sign four transactions</h2>
      <p className="muted">
        Each step is built by the API, signed in your wallet, and confirmed on
        preprod before the next one starts. Expect 10 to 60 seconds per step.
      </p>

      <ol className="steps">
        {CREATE_STEPS.map((step, index) => {
          const status = progress[index] ?? "waiting";
          return (
            <li key={step.name} className={`step ${status}`}>
              <span className="step-index">{index + 1}</span>
              <div className="step-body">
                <span className="step-title">{step.title}</span>
                <span className="step-detail">{step.detail}</span>
              </div>
              <span className="step-state">{LABEL[status]}</span>
            </li>
          );
        })}
      </ol>

      {vaultAddress ? (
        <p className="muted mono" title={vaultAddress}>
          vault {vaultAddress}
        </p>
      ) : null}

      {failure ? (
        <Notice kind="error" title="The wizard stopped">
          {failure}
        </Notice>
      ) : null}

      {failed ? (
        <div className="card-actions">
          <button type="button" className="btn" onClick={onRestart} disabled={busy}>
            Start a new draft
          </button>
          <button type="button" className="btn primary" onClick={onRetry} disabled={busy}>
            {busy ? "retrying" : "Retry this step"}
          </button>
        </div>
      ) : null}

      {!failed && busy ? (
        <p className="hint">Keep this tab open. The draft cannot be recovered after a reload.</p>
      ) : null}
    </section>
  );
}
