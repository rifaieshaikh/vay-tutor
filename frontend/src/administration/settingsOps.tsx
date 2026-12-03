import { FormEvent, useState } from "react";
import { api } from "../api";
import { notify } from "../notify";
import { StudentDialog } from "../ui";

export type BackupStatus = {
  exists: boolean;
  path: string | null;
  size: number;
  modified_at: string | null;
  hint?: string;
};

type SaveHandle = {
  name?: string;
  createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
};

type VayDesktop = {
  isHost?: boolean;
  pickBackupSavePath: (suggestedName: string) => Promise<string | null>;
  writeBackupFile: (filePath: string, data: ArrayBuffer) => Promise<string>;
};

function desktopBridge() {
  return (window as Window & { vayDesktop?: VayDesktop }).vayDesktop;
}

function backupSavePicker() {
  return (window as Window & {
    showSaveFilePicker?: (options: {
      suggestedName?: string;
      startIn?: string;
      types?: { description: string; accept: Record<string, string[]> }[];
    }) => Promise<SaveHandle>;
  }).showSaveFilePicker;
}

function suggestedBackupName() {
  return `vay-tutor-backup-${new Date().toISOString().slice(0, 10)}.zip`;
}

function saveBackupWithDownload(blob: Blob) {
  const suggested = suggestedBackupName();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = suggested;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return suggested;
}

function backupSaveHelp() {
  if (desktopBridge()?.pickBackupSavePath) {
    return "A Save dialog opens so you choose the folder and file name (Electron).";
  }
  if (backupSavePicker()) {
    return "A Save dialog opens so you choose the folder and file name.";
  }
  return "Firefox and Safari cannot open a folder picker from the page. The backup downloads next — in Firefox open Settings → General → Files and Applications and turn on “Always ask you where to save files” so you can choose the folder.";
}

export function BackupDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void | Promise<void> }) {
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const suggested = suggestedBackupName();
      const desktop = desktopBridge();
      let desktopPath: string | null = null;
      let handle: SaveHandle | null = null;
      if (desktop?.pickBackupSavePath) {
        desktopPath = await desktop.pickBackupSavePath(suggested);
        if (!desktopPath) {
          setSaving(false);
          return;
        }
      } else {
        const picker = backupSavePicker();
        if (picker) {
          handle = await picker({
            suggestedName: suggested,
            startIn: "documents",
            types: [{ description: "Vay Tutor backup", accept: { "application/zip": [".zip"] } }],
          });
        }
      }
      const response = await fetch("/api/v1/ops/backups", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Client-Version": "1.0.0" },
        credentials: "include",
        cache: "no-store",
        body: JSON.stringify({ passphrase, passphrase_confirm: confirm }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error?.message || "The backup could not be created.");
      }
      const blob = await response.blob();
      let name = suggested;
      if (desktopPath && desktop?.writeBackupFile) {
        const saved = await desktop.writeBackupFile(desktopPath, await blob.arrayBuffer());
        name = saved.split(/[/\\]/).pop() || suggested;
      } else if (handle) {
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        name = handle.name || suggested;
      } else {
        // Firefox/Safari web: no showSaveFilePicker (Mozilla rejected that API).
        name = saveBackupWithDownload(blob);
      }
      notify(`Backup saved as ${name}.`);
      await onDone();
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") {
        setSaving(false);
        return;
      }
      setError(reason instanceof Error ? reason.message : "The backup could not be created.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Back up now" onClose={onClose}>
      <form className="form-grid" onSubmit={save}>
        <p className="span-2">{backupSaveHelp()}</p>
        <label>Backup key
          <input type="password" autoComplete="new-password" value={passphrase} aria-label="Backup key" onChange={(event) => setPassphrase(event.target.value)} />
        </label>
        <label>Confirm backup key
          <input type="password" autoComplete="new-password" value={confirm} aria-label="Confirm backup key" onChange={(event) => setConfirm(event.target.value)} />
        </label>
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving || passphrase.length < 8 || passphrase !== confirm}>{saving ? "Backing up…" : "Back up"}</button>
        </div>
      </form>
    </StudentDialog>
  );
}

export function RestoreDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [passphrase, setPassphrase] = useState("");
  const [phrase, setPhrase] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function restore(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const body = new FormData();
      body.set("passphrase", passphrase);
      body.set("confirm", phrase);
      if (file) body.set("archive", file);
      await api("/api/v1/ops/restores", { method: "POST", body });
      notify("Restore finished. Sign in with an account from the backup.");
      onDone();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The backup was not restored.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Restore from backup" onClose={onClose}>
      <form className="form-grid" onSubmit={restore}>
        <p className="span-2">This replaces the entire institute database and files, including users and passwords. Choose the backup zip you saved earlier.</p>
        <label className="span-2">Backup file
          <input
            type="file"
            accept=".zip,application/zip"
            aria-label="Backup file"
            required
            onChange={(event) => setFile(event.target.files?.[0] || null)}
          />
        </label>
        <label>Backup key
          <input type="password" autoComplete="current-password" value={passphrase} aria-label="Backup key" onChange={(event) => setPassphrase(event.target.value)} />
        </label>
        <label>Type RESTORE
          <input value={phrase} aria-label="Type RESTORE" autoComplete="off" onChange={(event) => setPhrase(event.target.value)} />
        </label>
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="submit" className="destructive" disabled={saving || !file || !passphrase || phrase !== "RESTORE"}>
            {saving ? "Restoring…" : "Restore"}
          </button>
        </div>
      </form>
    </StudentDialog>
  );
}

export function FactoryReset({ onClose }: { onClose: () => void }) {
  const [phrase, setPhrase] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function reset(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api("/api/v1/factory-reset", { method: "POST", body: JSON.stringify({ confirm: phrase }) });
      window.location.replace("/");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The install was not reset.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Factory reset" onClose={onClose}>
      <form className="form-grid" onSubmit={reset}>
        <p className="span-2">This wipes every record and uploaded file on this install. The next screen asks you to create the institute again.</p>
        <label className="span-2">Type RESET
          <input value={phrase} aria-label="Type RESET" autoComplete="off" onChange={(event) => setPhrase(event.target.value)} />
        </label>
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="submit" className="destructive" disabled={saving || phrase !== "RESET"}>{saving ? "Wiping…" : "Wipe all data"}</button>
        </div>
      </form>
    </StudentDialog>
  );
}
