import { Button } from "../../ui";

type Props = {
  connected: boolean;
  unavailable?: boolean;
  busy?: boolean;
  error?: string;
  onConnect?: () => void;
  onDisconnect?: () => void;
  canManage?: boolean;
  compact?: boolean;
};

export function WhatsappStatusBadge({
  connected,
  unavailable,
  busy,
  error,
  onConnect,
  onDisconnect,
  canManage,
  compact,
}: Props) {
  if (unavailable) {
    return (
      <div className="whatsapp-status is-down">
        <span className="whatsapp-status-pill is-down">Unavailable</span>
        <p className="meta">{error || "WhatsApp service is not reachable on this host."}</p>
      </div>
    );
  }

  if (compact) {
    return (
      <div className="actions" style={{ flexWrap: "wrap", margin: 0 }}>
        {connected ? (
          <span className="whatsapp-status-pill is-up">Connected</span>
        ) : (
          <Button variant="secondary" type="button" disabled={busy || !onConnect} onClick={onConnect} pending={busy} pendingLabel="Checking…">
            Connect WhatsApp
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="whatsapp-status">
      <div className="whatsapp-status-row">
        <span className={`whatsapp-status-pill ${connected ? "is-up" : "is-off"}`}>
          {connected ? "Connected" : "Not connected"}
        </span>
        <div className="actions" style={{ margin: 0 }}>
          {connected ? (
            canManage && onDisconnect ? (
              <Button variant="quiet" type="button" disabled={busy} onClick={onDisconnect} pending={busy} pendingLabel="Working…">
                Disconnect
              </Button>
            ) : null
          ) : (
            <Button type="button" disabled={busy || !onConnect} onClick={onConnect} pending={busy} pendingLabel="Checking…">
              Connect with QR
            </Button>
          )}
        </div>
      </div>
      <p className="meta">
        {connected
          ? "This linked phone is used for all institute WhatsApp sends until you disconnect."
          : "Scan a QR code once. Scholarship send and other features reuse the same session."}
      </p>
      {error && !connected ? <p className="error">{error}</p> : null}
    </div>
  );
}
