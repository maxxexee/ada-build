import { useMemo, useState } from "react";

import { api } from "../../api/client.js";
import type { VaultView } from "../../api/types.js";
import { describeError } from "../../lib/errors.js";
import { amount } from "../../lib/format.js";
import { submissionOf, waitForTx } from "../../lib/tx.js";
import { Notice } from "../../ui/Notice.js";
import { keyHashOf } from "../../wallet/cip30.js";
import { useWallet } from "../../wallet/context.js";

type RevokePanelProps = {
  view: VaultView;
  asset: string;
  onSettled: () => void;
};

function ClosedPanel() {
  return (
    <section className="card" id="close">
      <h2 className="card-title">Close vault</h2>
      <p className="card-sub">
        This vault is closed. The NFT is burned, the balance is back with the
        admin, and the next agent payment fails because the vault no longer
        exists.
      </p>
    </section>
  );
}

function CloseAction({
  isAdmin,
  busy,
  error,
  onClose,
}: {
  isAdmin: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
}) {
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <>
        <button
          type="button"
          className="btn danger block"
          onClick={() => setConfirming(true)}
          disabled={!isAdmin}
        >
          Close the vault
        </button>
        {error ? <Notice kind="error">{error}</Notice> : null}
      </>
    );
  }

  return (
    <div className="confirm">
      <p>Burn the vault NFT and sweep the balance now?</p>
      <div className="row">
        <button
          type="button"
          className="btn sm"
          onClick={() => setConfirming(false)}
          disabled={busy}
        >
          Keep it open
        </button>
        <button
          type="button"
          className="btn sm danger"
          onClick={() => {
            setConfirming(false);
            onClose();
          }}
          disabled={busy}
        >
          {busy ? (
            <>
              <span className="spinner" /> closing
            </>
          ) : (
            "Sign and close"
          )}
        </button>
      </div>
      {error ? <Notice kind="error">{error}</Notice> : null}
    </div>
  );
}

export function RevokePanel({ view, asset, onSettled }: RevokePanelProps) {
  const wallet = useWallet();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [closed, setClosed] = useState(false);

  const adminHash = useMemo(() => {
    if (!wallet.address) return null;
    try {
      return keyHashOf(wallet.address);
    } catch {
      return null;
    }
  }, [wallet.address]);

  if (view.status === "frozen" || closed) return <ClosedPanel />;
  if (!view.capabilities.revoke) {
    return (
      <section className="card" id="close">
        <h2 className="card-title">Close vault</h2>
        <p className="card-sub">
          This instance cannot derive the vault's policy parameters, because it
          did not create the vault or created it before the settlement fee, so it
          cannot build the close transaction.
        </p>
      </section>
    );
  }

  const isAdmin = adminHash !== null && adminHash === view.admin?.keyHash;

  async function close() {
    if (!wallet.address) return;
    setBusy(true);
    setError(null);
    try {
      const { tx } = await api.revoke(view.address, wallet.address);
      const signed = await wallet.sign(tx.cbor);
      const submission = submissionOf(tx.cbor, signed);
      await api.submit(submission.cbor, wallet.address, false, submission.witnesses);
      if (await waitForTx(tx.hash, wallet.address)) {
        setClosed(true);
      } else {
        setError("The close transaction is sent but not in a block yet. Reload in a minute.");
      }
      onSettled();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" id="close">
      <div className="card-head">
        <h2 className="card-title">Close vault</h2>
        <span className="tag">admin only</span>
      </div>
      <p className="card-sub">
        Closing sweeps {amount(view.balance.usdm)} {asset} and{" "}
        {amount(view.balance.ada)} ADA back to the admin in one transaction. The
        agent key cannot do this, and it cannot be undone.
      </p>

      {!isAdmin ? (
        <p className="hint">
          Connect the admin wallet to close this vault. Any other wallet is
          refused by the settings script.
        </p>
      ) : null}

      <CloseAction
        isAdmin={isAdmin}
        busy={busy}
        error={error}
        onClose={() => void close()}
      />
    </section>
  );
}
