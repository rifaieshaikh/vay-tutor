import { FormEvent, useState } from "react";
import { api } from "../api";
import { Band, BandFields, bandsPayload, bandsReady, draftsFrom } from "../bands";
import { StudentDialog } from "../ui";

export type Policy = {
  version: number;
  ranking?: string;
  aggregate?: string;
  self_publication?: boolean;
  passing_threshold?: number | null;
  bands?: Band[];
  published_on_earlier_version?: number;
};

export function PolicyForm({ policy, onClose, onSaved }: { policy: Policy; onClose: () => void; onSaved: (policy: Policy) => void }) {
  const [rows, setRows] = useState(draftsFrom(policy.bands));
  const [threshold, setThreshold] = useState(policy.passing_threshold == null ? "" : String(policy.passing_threshold));
  const [publication, setPublication] = useState(Boolean(policy.self_publication));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const ready = bandsReady(rows);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const next = await api<Policy>("/api/v1/policies", {
        method: "POST",
        body: JSON.stringify({
          bands: bandsPayload(rows),
          passing_threshold: threshold.trim() === "" ? null : Number(threshold),
          self_publication: publication,
        }),
      });
      onSaved(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the settings.");
      setSaving(false);
    }
  }

  return (
    <StudentDialog title="Edit settings" onClose={onClose}>
      <form className="form-grid" onSubmit={save}>
        <p className="meta span-2">Saving starts policy version {policy.version + 1}. Courses and marksheets can set their own bands; otherwise these apply. Totals that mix courses still use these. The line belongs to the band below it, except the lowest band, which stays below its line. Tick Needs attention on bands that should appear on progress cards (Emerging and Progressing by default).</p>
        <BandFields rows={rows} onChange={setRows} />
        <label>Passing threshold
          <input type="number" min={0} max={100} step="0.01" value={threshold} aria-label="Passing threshold" placeholder="Not set" onChange={(event) => setThreshold(event.target.value)} />
        </label>
        <label>Self-publication
          <select aria-label="Self-publication" value={publication ? "on" : "off"} onChange={(event) => setPublication(event.target.value === "on")}>
            <option value="off">Off</option>
            <option value="on">On</option>
          </select>
        </label>
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving || !ready}>Save</button>
        </div>
      </form>
    </StudentDialog>
  );
}
