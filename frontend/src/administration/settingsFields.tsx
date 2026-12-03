import { FormEvent, useEffect, useState } from "react";
import { api } from "../api";
import { notify } from "../notify";
import { Button } from "../ui";

const TIMEZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Asia/Tokyo", "Europe/London", "America/New_York", "UTC"];

export function AccentField({
  initial,
  canEdit,
  onSaved,
}: {
  initial: string;
  canEdit: boolean;
  onSaved: () => Promise<void>;
}) {
  const [draft, setDraft] = useState(initial || "#0f6e6b");
  const [saved, setSaved] = useState(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSaved(initial);
    setDraft(initial || "#0f6e6b");
  }, [initial]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const body = await api<{ accent?: string | null }>("/api/v1/institute", {
        method: "PATCH",
        body: JSON.stringify({ accent: draft }),
      });
      const next = body.accent || "";
      setSaved(next);
      setDraft(next || "#0f6e6b");
      await onSaved();
      notify(next ? "Saved the institute accent colour." : "Cleared the institute accent colour.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the accent.");
    } finally {
      setSaving(false);
    }
  }

  async function clearAccent() {
    setSaving(true);
    setError("");
    try {
      await api("/api/v1/institute", { method: "PATCH", body: JSON.stringify({ accent: null }) });
      setSaved("");
      setDraft("#0f6e6b");
      await onSaved();
      notify("Cleared the institute accent colour.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not clear the accent.");
    } finally {
      setSaving(false);
    }
  }

  if (!canEdit) {
    return saved ? (
      <span className="inline-correct">
        <span className="band-swatch" style={{ background: saved }} aria-hidden="true" />
        {saved}
      </span>
    ) : (
      <>Default</>
    );
  }

  return (
    <form onSubmit={save} className="inline-correct accent-field">
      <input
        type="color"
        aria-label="Institute accent colour"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <input
        type="text"
        aria-label="Institute accent hex"
        value={draft}
        pattern="#[0-9A-Fa-f]{6}"
        onChange={(event) => setDraft(event.target.value)}
      />
      <Button type="submit" pending={saving} disabled={draft.toLowerCase() === (saved || "").toLowerCase()}>
        Save
      </Button>
      {saved ? (
        <Button type="button" variant="secondary" disabled={saving} onClick={() => void clearAccent()}>
          Use default
        </Button>
      ) : null}
      {error ? <span className="error" role="alert">{error}</span> : null}
    </form>
  );
}

export function TimezoneField({ initial, canEdit }: { initial: string; canEdit: boolean }) {
  const [zone, setZone] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const choices = TIMEZONES.includes(zone) ? TIMEZONES : [zone, ...TIMEZONES];

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const saved = await api<{ timezone: string }>("/api/v1/institute", {
        method: "PATCH",
        body: JSON.stringify({ timezone: draft }),
      });
      setZone(saved.timezone);
      setDraft(saved.timezone);
      notify("Saved the institute timezone. Follow-up dates use this calendar.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the timezone.");
    } finally {
      setSaving(false);
    }
  }

  if (!canEdit) return <>{zone}</>;
  return (
    <form onSubmit={save} className="inline-correct">
      <select aria-label="Institute timezone" value={draft} onChange={(event) => setDraft(event.target.value)}>
        {choices.map((item) => <option key={item} value={item}>{item}</option>)}
      </select>
      <button type="submit" disabled={saving || draft === zone}>Save</button>
      {error ? <span className="error" role="alert">{error}</span> : null}
    </form>
  );
}
