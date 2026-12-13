const STEPS = [
  { key: "policy", label: "Policy and allowlist" },
  { key: "agent", label: "Agent key" },
  { key: "sign", label: "Create the vault" },
] as const;

export type WizardStage = (typeof STEPS)[number]["key"];

export function Stepper({ stage }: { stage: WizardStage }) {
  const current = STEPS.findIndex((step) => step.key === stage);
  return (
    <div className="stepper">
      {STEPS.map((step, index) => (
        <div
          key={step.key}
          className={`stepper-step ${index === current ? "active" : ""} ${index < current ? "done" : ""}`}
        >
          <b>{index + 1}</b>
          {step.label}
        </div>
      ))}
    </div>
  );
}
