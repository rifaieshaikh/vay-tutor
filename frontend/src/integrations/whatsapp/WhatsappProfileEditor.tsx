import { FormEvent, useEffect, useMemo, useState } from "react";
import { api } from "../../api";
import { notify } from "../../notify";
import { StudentDialog } from "../../ui";
import { WHATSAPP_STYLES, type WhatsappProfile } from "./types";

const IMAGE_STYLES = new Set(["image", "image_then_text", "text_then_image"]);
const QUALIFIED_KEY = "scholarship.marksheet";
const NOT_QUALIFIED_KEY = "scholarship.marksheet.not_qualified";

type Scenario = "qualified" | "not_qualified";

function scenarioFor(key: string): Scenario | null {
  if (key === QUALIFIED_KEY) return "qualified";
  if (key === NOT_QUALIFIED_KEY) return "not_qualified";
  return null;
}

export function WhatsappProfileEditor() {
  const [profiles, setProfiles] = useState<WhatsappProfile[]>([]);
  const [scenario, setScenario] = useState<Scenario>("qualified");
  const [selectedKey, setSelectedKey] = useState("");
  const [style, setStyle] = useState("image");
  const [template, setTemplate] = useState("");
  const [defaults, setDefaults] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<{
    text: string;
    style: string;
    image_data_url?: string | null;
  } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const scholarshipProfiles = useMemo(() => {
    const qualified = profiles.find((item) => item.key === QUALIFIED_KEY) || null;
    const notQualified = profiles.find((item) => item.key === NOT_QUALIFIED_KEY) || null;
    return { qualified, notQualified };
  }, [profiles]);

  const otherProfiles = useMemo(
    () => profiles.filter((item) => !scenarioFor(item.key)),
    [profiles],
  );

  const selected = profiles.find((item) => item.key === selectedKey) || null;
  const styleChoices =
    selected?.system && selected.media?.kind === "image"
      ? WHATSAPP_STYLES.filter((item) => IMAGE_STYLES.has(item))
      : WHATSAPP_STYLES;

  function applyProfile(profile: WhatsappProfile) {
    setSelectedKey(profile.key);
    setStyle(profile.style);
    setTemplate(profile.template);
    const next: Record<string, string> = {};
    for (const param of profile.params) {
      next[param.key] = param.default || "";
    }
    setDefaults(next);
    setPreview(null);
    const nextScenario = scenarioFor(profile.key);
    if (nextScenario) setScenario(nextScenario);
  }

  async function load() {
    setLoading(true);
    setError("");
    try {
      const page = await api<{ items: WhatsappProfile[] }>("/api/v1/integrations/whatsapp/profiles");
      setProfiles(page.items);
      const preferred =
        page.items.find((item) => item.key === QUALIFIED_KEY) ||
        page.items.find((item) => item.key === NOT_QUALIFIED_KEY) ||
        page.items[0];
      if (preferred) applyProfile(preferred);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load WhatsApp profiles.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load().catch(() => undefined);
  }, []);

  function pickScenario(next: Scenario) {
    setScenario(next);
    const profile = next === "qualified" ? scholarshipProfiles.qualified : scholarshipProfiles.notQualified;
    if (profile) applyProfile(profile);
  }

  async function runPreview() {
    if (!selectedKey) return;
    setPreviewing(true);
    try {
      const result = await api<{ text: string; style: string; image_data_url?: string | null }>(
        "/api/v1/integrations/whatsapp/preview",
        {
          method: "POST",
          body: JSON.stringify({
            key: selectedKey,
            params: defaults,
            template,
            style,
          }),
        },
      );
      setPreview({
        text: result.text || "",
        style: result.style || style,
        image_data_url: result.image_data_url || null,
      });
    } catch (reason) {
      setPreview(null);
      notify(reason instanceof Error ? reason.message : "Preview failed.");
    } finally {
      setPreviewing(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!selectedKey) return;
    setSaving(true);
    setError("");
    try {
      const updated = await api<WhatsappProfile>(`/api/v1/integrations/whatsapp/profiles/${selectedKey}`, {
        method: "PUT",
        body: JSON.stringify({
          style,
          template,
          param_defaults: defaults,
        }),
      });
      setProfiles((current) => current.map((item) => (item.key === updated.key ? updated : item)));
      applyProfile(updated);
      notify("Message template saved.");
      await runPreview();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the profile.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p>Loading message templates…</p>;
  if (!profiles.length) return <p className="meta">No WhatsApp message profiles yet.</p>;

  const editableDefaults = (selected?.params || []).filter((param) => param.key !== "name");

  return (
    <div className="whatsapp-profiles">
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}

      {(scholarshipProfiles.qualified || scholarshipProfiles.notQualified) && (
        <div className="whatsapp-scenario-tabs" role="tablist" aria-label="Scholarship message scenario">
          <button
            type="button"
            role="tab"
            className={scenario === "qualified" ? "is-active" : undefined}
            aria-selected={scenario === "qualified"}
            disabled={!scholarshipProfiles.qualified}
            onClick={() => pickScenario("qualified")}
          >
            Qualified
          </button>
          <button
            type="button"
            role="tab"
            className={scenario === "not_qualified" ? "is-active" : undefined}
            aria-selected={scenario === "not_qualified"}
            disabled={!scholarshipProfiles.notQualified}
            onClick={() => pickScenario("not_qualified")}
          >
            Not qualified
          </button>
        </div>
      )}

      {!scholarshipProfiles.qualified && !scholarshipProfiles.notQualified && otherProfiles.length ? (
        <label>
          Profile
          <select
            value={selectedKey}
            onChange={(event) => {
              const profile = profiles.find((item) => item.key === event.target.value);
              if (profile) applyProfile(profile);
            }}
            aria-label="WhatsApp profile"
          >
            {profiles.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
                {item.system ? " (system)" : ""}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <p className="meta">
        {scenario === "not_qualified"
          ? "Sent when the student has not qualified. Edit this copy separately from the congratulations message."
          : "Sent when the student has qualified. Use {{name}}, {{exam_title}}, and {{office_phone}}."}
      </p>

      <form className="whatsapp-profile-form" onSubmit={save}>
        <div className="form-grid">
          <label>
            Send style
            <select value={style} onChange={(event) => setStyle(event.target.value)} aria-label="Send style">
              {styleChoices.map((item) => (
                <option key={item} value={item}>
                  {item.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
          {editableDefaults.map((param) => (
            <label key={param.key} className={param.key === "office_phone" ? "span-2" : undefined}>
              {param.key === "exam_title"
                ? "Default exam title"
                : param.key === "office_phone"
                  ? "Office phone"
                  : param.key}
              <input
                value={defaults[param.key] || ""}
                onChange={(event) => setDefaults((current) => ({ ...current, [param.key]: event.target.value }))}
                aria-label={param.key === "office_phone" ? "Office phone" : `Default for ${param.key}`}
                placeholder={
                  param.key === "office_phone" ? "e.g. 9747 48 6666 / 9947 60 3072" : undefined
                }
              />
            </label>
          ))}
          <label className="span-2">
            Message template
            <textarea
              rows={5}
              value={template}
              onChange={(event) => setTemplate(event.target.value)}
              aria-label="Message template"
              required
            />
          </label>
        </div>
        <div className="actions">
          <button type="button" className="button ghost" onClick={runPreview} disabled={previewing}>
            {previewing ? "Previewing…" : "Preview"}
          </button>
          <button type="submit" className="button" disabled={saving}>
            {saving ? "Saving…" : "Save template"}
          </button>
        </div>
      </form>

      {preview ? (
        <StudentDialog title="Message preview" onClose={() => setPreview(null)}>
          <div className="whatsapp-preview whatsapp-preview-dialog">
            <p className="meta">Send style: {preview.style.replaceAll("_", " ")}</p>
            <div className="whatsapp-preview-bubble" data-style={preview.style}>
              {preview.style === "text_then_image" && preview.text ? (
                <p className="whatsapp-preview-text">{preview.text}</p>
              ) : null}
              {preview.image_data_url ? (
                <img
                  className="whatsapp-preview-image"
                  src={preview.image_data_url}
                  alt="Sample marksheet for this message"
                />
              ) : IMAGE_STYLES.has(preview.style) ? (
                <p className="meta">Image attachment (generated when sending a student marksheet).</p>
              ) : null}
              {preview.style !== "text_then_image" && preview.text ? (
                <p className="whatsapp-preview-text">{preview.text}</p>
              ) : null}
            </div>
          </div>
        </StudentDialog>
      ) : null}

      {otherProfiles.length && (scholarshipProfiles.qualified || scholarshipProfiles.notQualified) ? (
        <details className="whatsapp-other-profiles">
          <summary>Other profiles ({otherProfiles.length})</summary>
          <label>
            Profile
            <select
              value={scenarioFor(selectedKey) ? "" : selectedKey}
              onChange={(event) => {
                const profile = profiles.find((item) => item.key === event.target.value);
                if (profile) applyProfile(profile);
              }}
              aria-label="Other WhatsApp profile"
            >
              <option value="">Choose…</option>
              {otherProfiles.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        </details>
      ) : null}
    </div>
  );
}
