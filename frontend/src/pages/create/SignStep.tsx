import { useEffect, useState } from "react";

import { Notice } from "../../ui/Notice.js";
import { CREATE_STEPS, type StepStatus } from "./steps.js";

type SignStepProps = {
  progress: StepStatus[];
  activity: string | null;
  failure: string | null;
  busy: boolean;
  pending: boolean;
  needsSeeds: boolean;
  seedSent: boolean;
  startedAt: number;
  vaultAddress: string | null;
  onRetry: () => void;
  onRestart: () => void;
  onRebuild: () => void;
  onPrepareSeeds: () => void;
};

const LABEL: Record<StepStatus, string> = {
  waiting: "queued",
  active: "running",
  done: "done",
  error: "stopped",
};

function useElapsedSeconds(startedAt: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (startedAt === 0) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);
  if (startedAt === 0) return 0;
  return Math.max(0, Math.floor((now - startedAt) / 1000));
}

function StepList({ progress }: { progress: StepStatus[] }) {
  return (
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
  );
}

export function SignStep({
  progress,
  activity,
  failure,
  busy,
  pending,
  needsSeeds,
  seedSent,
  startedAt,
  vaultAddress,
  onRetry,
  onRestart,
  onRebuild,
  onPrepareSeeds,
}: SignStepProps) {
  const seconds = useElapsedSeconds(startedAt);
  const failed = progress.some((status) => status === "error");
  const canRetry = failed || pending;
  const canRestart = (canRetry || failure !== null) && !needsSeeds;

  return (
    <section className="card">
      <h2 className="card-title">Sign one or two transactions</h2>
      <p className="muted">
        The API builds every transaction the vault needs. The settings script
        comes first; the vault NFT, its three spenders and your deposit follow
        in one transaction. The vault is ready when the last one is in a block.
      </p>

      <StepList progress={progress} />

      {activity && (busy || pending) ? (
        <p className="progress-line">
          <span className="progress-dot" aria-hidden="true" />
          <span role="status">{activity}</span>
          <span className="progress-clock mono" aria-hidden="true">
            {seconds}s
          </span>
        </p>
      ) : null}

      {vaultAddress ? (
        <p className="muted mono" title={vaultAddress}>
          vault {vaultAddress}
        </p>
      ) : null}

      {failure && pending ? (
        <Notice kind="info" title="Sent, not in a block yet">
          {failure} A rebuild makes a new transaction from what the chain holds now;
          the old one is refused if it lands after that.
        </Notice>
      ) : null}

      {failure && !pending && !needsSeeds ? (
        <Notice kind="error" title="The wizard stopped">
          {failure}
        </Notice>
      ) : null}

      {needsSeeds ? (
        <>
          <Notice kind="info" title="Clean ADA UTxOs are missing">
            {failure} The wizard can make the three it needs in one extra
            signature, paid from this wallet.
          </Notice>
          <div className="card-actions">
            <button type="button" className="btn primary" onClick={onPrepareSeeds} disabled={busy}>
              {busy ? "working" : seedSent ? "Check the split again" : "Make the three UTxOs"}
            </button>
            <button type="button" className="btn" onClick={onRestart} disabled={busy}>
              Start a new draft
            </button>
          </div>
        </>
      ) : null}

      {canRestart ? (
        <div className="card-actions">
          <button type="button" className="btn" onClick={onRestart} disabled={busy}>
            Start a new draft
          </button>
          {canRetry ? (
            <button type="button" className="btn primary" onClick={onRetry} disabled={busy}>
              {busy ? "working" : pending ? "Check again" : "Retry this step"}
            </button>
          ) : null}
          {pending ? (
            <button type="button" className="btn" onClick={onRebuild} disabled={busy}>
              Rebuild this step
            </button>
          ) : null}
        </div>
      ) : null}

      {busy && !pending ? (
        <p className="hint">
          The chain sets the pace: each transaction waits for a block. Keep this
          tab open, the draft cannot be recovered after a reload.
        </p>
      ) : null}
    </section>
  );
}
