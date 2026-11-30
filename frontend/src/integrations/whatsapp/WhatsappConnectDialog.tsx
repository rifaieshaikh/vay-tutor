import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { StudentDialog } from "../../ui";
import type { WhatsappQr, WhatsappStatus } from "./types";

type Props = {
  open: boolean;
  canRefresh?: boolean;
  paths: { status: string; qr: string; logout: string };
  onClose: () => void;
  onConnected: () => void;
};

export function WhatsappConnectDialog({ open, canRefresh = false, paths, onClose, onConnected }: Props) {
  const [qrData, setQrData] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const sawQr = useRef(false);
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let ticks = 0;
    let finishingTicks = 0;
    sawQr.current = false;
    setQrData(null);
    setMessage("Starting WhatsApp… the QR code usually appears within a minute.");

    async function finishConnected(source: { connected?: boolean; lastEvent?: string } = {}) {
      const event = source.lastEvent || "";
      const done = Boolean(source.connected) || event === "ready" || event.startsWith("ready:");
      if (!done) return false;
      onConnectedRef.current();
      return true;
    }

    async function poll() {
      try {
        const status = await api<WhatsappStatus>(paths.status);
        if (cancelled) return;
        if (await finishConnected(status)) return;
        const qr = await api<WhatsappQr>(paths.qr);
        if (cancelled) return;
        if (await finishConnected(qr)) return;
        if (qr.qr) sawQr.current = true;
        setQrData(qr.qr);
        ticks += 1;
        const event = qr.lastEvent || status.lastEvent || "";
        const finishing =
          event.startsWith("loading") ||
          event === "authenticated" ||
          event.startsWith("state:") ||
          (sawQr.current && !qr.qr);
        if (finishing) finishingTicks += 1;
        if (finishing && finishingTicks >= 20) {
          setMessage("Phone is linked. Close this window and try Send — or use Refresh QR if sending still fails.");
          setQrData(null);
        } else if (finishing) {
          setMessage("Phone linked — finishing connection. Keep this window open.");
          setQrData(null);
        } else if (qr.qr) {
          setMessage(
            qr.error ||
              "On your phone: WhatsApp → Linked devices → Link a device, then scan this code. One link covers all sends today.",
          );
        } else if (qr.error || status.error) {
          setMessage(qr.error || status.error || "WhatsApp could not start.");
        } else if (qr.initializing || status.initializing || ticks < 8) {
          setMessage("Starting WhatsApp… the QR code usually appears within a minute.");
        } else {
          setMessage("Still waiting for a QR code. Use Refresh QR if this stays blank.");
        }
      } catch (reason) {
        if (!cancelled) setMessage(reason instanceof Error ? reason.message : "WhatsApp is unavailable.");
      }
    }

    poll();
    const timer = window.setInterval(poll, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, paths.qr, paths.status]);

  async function refreshQr() {
    setQrData(null);
    sawQr.current = false;
    setMessage("Refreshing WhatsApp session…");
    try {
      await api(paths.logout, { method: "POST" });
      setMessage("Starting WhatsApp… the QR code usually appears within a minute.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Could not refresh WhatsApp.");
    }
  }

  if (!open) return null;

  return (
    <StudentDialog title="Connect WhatsApp" onClose={onClose}>
      <div className="stack">
        <p>{message || "Scan this QR code with WhatsApp on your phone."}</p>
        {qrData ? (
          <img src={qrData} alt="WhatsApp QR code" style={{ width: "16rem", height: "16rem" }} />
        ) : (
          <p className="page-lead">{sawQr.current ? "Finishing connection…" : "Waiting for QR…"}</p>
        )}
        <p className="page-lead">
          Connect once for the day. After this window closes, every Send uses the same link until you restart or
          disconnect.
        </p>
        <div className="actions">
          <button type="button" className="button ghost" onClick={onClose}>
            Cancel
          </button>
          {canRefresh ? (
            <button type="button" className="button secondary" onClick={refreshQr}>
              Refresh QR
            </button>
          ) : null}
        </div>
      </div>
    </StudentDialog>
  );
}
