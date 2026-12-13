import { useState, type FormEvent } from "react";

import { Field } from "../../ui/Field.js";

export type PolicyForm = {
  perPayment: string;
  daily: string;
  windowHours: string;
  deposit: string;
  allowlist: { address: string; name: string }[];
};

export const EMPTY_POLICY: PolicyForm = {
  perPayment: "2.00",
  daily: "10.00",
  windowHours: "24",
  deposit: "20.00",
  allowlist: [{ address: "", name: "" }],
};

const DECIMAL = /^\d+(\.\d{1,6})?$/;
const MAX_ALLOWLIST = 20;

function validate(form: PolicyForm): string | null {
  if (!DECIMAL.test(form.perPayment) || Number(form.perPayment) <= 0) {
    return "The per payment cap must be a positive amount with at most 6 decimals";
  }
  if (!DECIMAL.test(form.daily) || Number(form.daily) < Number(form.perPayment)) {
    return "The daily cap must be at least the per payment cap";
  }
  const hours = Number(form.windowHours);
  if (!Number.isInteger(hours) || hours < 1 || hours > 720) {
    return "The window must be a whole number of hours from 1 to 720";
  }
  if (!DECIMAL.test(form.deposit) || Number(form.deposit) <= 0) {
    return "The deposit must be a positive amount";
  }
  const entries = form.allowlist.filter((entry) => entry.address.trim() !== "");
  if (entries.length === 0) return "Add at least one merchant address";
  const invalid = entries.find((entry) => !entry.address.trim().startsWith("addr_test1"));
  if (invalid) return "Every merchant address must start with addr_test1";
  const unique = new Set(entries.map((entry) => entry.address.trim()));
  if (unique.size !== entries.length) return "The allowlist has a duplicate address";
  return null;
}

type FormProps = {
  form: PolicyForm;
  onChange: (form: PolicyForm) => void;
};

function PolicyFields({ form, onChange }: FormProps) {
  function set(key: keyof PolicyForm, value: string) {
    onChange({ ...form, [key]: value });
  }
  return (
    <div className="field-grid">
      <Field label="Per payment cap" hint="USDM">
        <input
          value={form.perPayment}
          onChange={(event) => set("perPayment", event.target.value)}
          inputMode="decimal"
        />
      </Field>
      <Field label="Daily cap" hint="USDM per window">
        <input
          value={form.daily}
          onChange={(event) => set("daily", event.target.value)}
          inputMode="decimal"
        />
      </Field>
      <Field label="Window" hint="hours, 1 to 720">
        <input
          value={form.windowHours}
          onChange={(event) => set("windowHours", event.target.value)}
          inputMode="numeric"
        />
      </Field>
      <Field label="Deposit" hint="USDM, moved in the last step">
        <input
          value={form.deposit}
          onChange={(event) => set("deposit", event.target.value)}
          inputMode="decimal"
        />
      </Field>
    </div>
  );
}

function AllowlistEditor({ form, onChange }: FormProps) {
  function setEntry(index: number, key: "address" | "name", value: string) {
    onChange({
      ...form,
      allowlist: form.allowlist.map((entry, position) =>
        position === index ? { ...entry, [key]: value } : entry,
      ),
    });
  }

  return (
    <>
      <div className="card-head allow-head">
        <h3 className="card-title">Merchant allowlist</h3>
        <button
          type="button"
          className="link"
          disabled={form.allowlist.length >= MAX_ALLOWLIST}
          onClick={() =>
            onChange({ ...form, allowlist: [...form.allowlist, { address: "", name: "" }] })
          }
        >
          add merchant
        </button>
      </div>
      <p className="muted">
        Only these addresses can be paid. The agent's own address is added
        automatically because it pays the transaction fee.
      </p>
      <div className="allow-list">
        {form.allowlist.map((entry, index) => (
          <div className="allow-row" key={index}>
            <input
              aria-label={`Merchant ${index + 1} name`}
              placeholder="Name, for the activity log"
              value={entry.name}
              onChange={(event) => setEntry(index, "name", event.target.value)}
            />
            <input
              aria-label={`Merchant ${index + 1} address`}
              placeholder="addr_test1…"
              value={entry.address}
              onChange={(event) => setEntry(index, "address", event.target.value)}
              spellCheck={false}
            />
            <button
              type="button"
              className="link"
              disabled={form.allowlist.length === 1}
              onClick={() =>
                onChange({
                  ...form,
                  allowlist: form.allowlist.filter((_, position) => position !== index),
                })
              }
            >
              remove
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

type PolicyStepProps = FormProps & {
  onNext: () => void;
  disabled?: boolean;
  fee: { bps: number; sweepMinUsdm: string } | null;
};

export function PolicyStep({
  form,
  onChange,
  onNext,
  disabled = false,
  fee,
}: PolicyStepProps) {
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const problem = validate(form);
    setError(problem);
    if (!problem) onNext();
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2 className="card-title">Policy</h2>
      <p className="muted">
        These numbers become script parameters. Changing them later means a
        different vault address, and this instance does not offer a reconfigure.
      </p>
      <PolicyFields form={form} onChange={onChange} />
      <AllowlistEditor form={form} onChange={onChange} />
      {error ? <p className="field-error">{error}</p> : null}
      {fee && fee.bps > 0 ? (
        <p className="hint">
          Glasswing charges {fee.bps / 100}% of each payment, enforced by the
          same script as your caps. It accrues on chain and sweeps to the
          treasury once it reaches {Number(fee.sweepMinUsdm)} USDM; whatever is
          still accruing when you close the vault is waived.
        </p>
      ) : null}
      <div className="card-actions">
        <span className="hint">
          The admin wallet needs 60 ADA, and three ADA-only UTxOs of 5 ADA: two
          seeds and the collateral.
        </span>
        <button type="submit" className="btn primary" disabled={disabled}>
          Continue to the agent key
        </button>
      </div>
    </form>
  );
}
