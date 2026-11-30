import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { notify } from "../../notify";
import type { WhatsappStatus } from "./types";

const STATUS_PATH = "/api/v1/integrations/whatsapp/status";
const QR_PATH = "/api/v1/integrations/whatsapp/qr";
const LOGOUT_PATH = "/api/v1/integrations/whatsapp/logout";

export function useWhatsappSession(options?: { pollMs?: number; enabled?: boolean }) {
  const pollMs = options?.pollMs ?? 15000;
  const enabled = options?.enabled ?? true;
  const [connected, setConnected] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [error, setError] = useState("");
  const onConnectedRef = useRef<(() => void) | null>(null);

  const refresh = useCallback(async () => {
    if (!enabled) return false;
    try {
      const status = await api<WhatsappStatus>(STATUS_PATH);
      setConnected(Boolean(status.connected));
      setUnavailable(false);
      setError(status.error || "");
      return Boolean(status.connected);
    } catch (reason) {
      setConnected(false);
      setUnavailable(true);
      setError(reason instanceof Error ? reason.message : "WhatsApp is unavailable.");
      return false;
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    refresh().catch(() => undefined);
    const timer = window.setInterval(() => {
      refresh().catch(() => undefined);
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [enabled, pollMs, refresh]);

  async function connect(onConnected?: () => void) {
    setBusy(true);
    try {
      const already = await refresh();
      if (already) {
        notify("WhatsApp is already connected for today.");
        onConnected?.();
        return true;
      }
      onConnectedRef.current = onConnected || null;
      setDialogOpen(true);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function openConnectDialog(onConnected?: () => void) {
    onConnectedRef.current = onConnected || null;
    setDialogOpen(true);
  }

  function closeDialog() {
    setDialogOpen(false);
    onConnectedRef.current = null;
  }

  function handleConnected() {
    setConnected(true);
    setDialogOpen(false);
    setUnavailable(false);
    notify("WhatsApp connected. Sends will use this link until you disconnect.");
    const cb = onConnectedRef.current;
    onConnectedRef.current = null;
    cb?.();
  }

  async function disconnect() {
    setBusy(true);
    try {
      await api(LOGOUT_PATH, { method: "POST" });
      setConnected(false);
      notify("WhatsApp disconnected.");
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "Could not disconnect WhatsApp.");
    } finally {
      setBusy(false);
    }
  }

  return {
    connected,
    unavailable,
    busy,
    error,
    dialogOpen,
    refresh,
    connect,
    openConnectDialog,
    closeDialog,
    handleConnected,
    disconnect,
    paths: { status: STATUS_PATH, qr: QR_PATH, logout: LOGOUT_PATH },
  };
}

export type WhatsappSessionApi = ReturnType<typeof useWhatsappSession>;
