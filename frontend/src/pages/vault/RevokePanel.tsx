import { useMemo, useState } from "react";

import { api } from "../../api/client.js";
import type { VaultView } from "../../api/types.js";
import { describeError } from "../../lib/errors.js";
import { amount } from "../../lib/format.js";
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
    <section className="card">
      <h2 className="card-title">Close vault</h2>
      <p className="muted">
        This vault is closed. The NFT is burned, the balance is back with the
        admin, and the next agent payment fails because the vault no longer
        exists.
      </p>
    </section>
  );
}

function CloseControls({
  isAdmin,
  confirming,
  busy,
  onConfirm,
  onCancel,
  onClose,
}: {
  isAdmin: boolean;
  confirming: boolean;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onClose: () => void;
}) {
  if (!confirming) {
    return (
      <button type="button" className="btn danger" onClick={onConfirm} disabled={!isAdmin}>
        Close the vault
      </button>
    );
  }
  return (
    <div className="confirm">
      <p>Burn the vault NFT and sweep the balance now?</p>
      <div className="card-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          Keep it open
        </button>
        <button type="button" className="btn danger" onClick={onClose} disabled={busy}>
          {busy ? "closing" : "Sign and close"}
        </button>
      </div>
    </div>
  );
}

export function RevokePanel({ view, asset, onSettled }: RevokePanelProps) {
  const wallet = useWallet();
  const [confirming, setConfirming] = useState(false);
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
      <section className="card">
        <h2 className="card-title">Close vault</h2>
        <p className="muted">
          This instance did not create the vault, so it cannot build the close
          transaction.
        </p>
      </section>
    );
  }

  async function close() {
    if (!wallet.address) return;
    setBusy(true);
    setError(null);
    try {
      const { tx } = await api.revoke(view.address, wallet.address);
      const signed = await wallet.sign(tx.cbor);
      await api.submit(signed, wallet.address);
      setClosed(true);
      setConfirming(false);
      onSettled();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2 className="card-title">Close vault</h2>
      <p className="muted">
        Closing returns {amount(view.balance.usdm)} {asset} and{" "}
        {amount(view.balance.ada)} ADA to the admin in one transaction. It cannot
        be undone.
      </p>
      {adminHash === null || adminHash !== view.admin?.keyHash ? (
        <p className="hint">
          Connect the admin wallet to close this vault. Any other wallet is
          refused by the settings script.
        </p>
      ) : null}
      <CloseControls
        isAdmin={adminHash !== null && adminHash === view.admin?.keyHash}
        confirming={confirming}
        busy={busy}
        onConfirm={() => setConfirming(true)}
        onCancel={() => setConfirming(false)}
        onClose={() => void close()}
      />
      {error ? <Notice kind="error">{error}</Notice> : null}
    </section>
  );
}
