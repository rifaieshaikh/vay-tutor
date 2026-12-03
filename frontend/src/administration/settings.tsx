import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { api, Session } from "../api";
import { useSession } from "../app/SessionProvider";
import {
  WhatsappConnectDialog,
  WhatsappProfileEditor,
  WhatsappStatusBadge,
  useWhatsappSession,
} from "../integrations/whatsapp";
import { notify } from "../notify";
import { ThemeMode, useTheme } from "../theme/ThemeProvider";
import { SettingsLayout } from "../layouts/PageShells";
import { askConfirm, Button, Icon } from "../ui";
import { AccentField, TimezoneField } from "./settingsFields";
import { CurriculumKinds } from "./settingsCurriculum";
import { BackupDialog, BackupStatus, FactoryReset, RestoreDialog } from "./settingsOps";
import { Policy, PolicyForm } from "./settingsPolicy";

const AGGREGATE_LABELS: Record<string, string> = {
  "maximum-marks-weighted": "Maximum marks weighted",
};

function aggregateLabel(value: string | undefined) {
  if (!value) return "Maximum marks weighted";
  return AGGREGATE_LABELS[value] || value.replaceAll("-", " ");
}

function rankingLabel(value: string | undefined) {
  if (!value || value === "dense") return "Dense rank";
  return value.replaceAll("-", " ");
}

function percentText(value: number) {
  return String(Math.round(value * 100) / 100);
}

export function SettingsPage({ session }: { session: Session }) {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [tab, setTab] = useState<"preferences" | "appearance" | "policy" | "curriculum" | "operations" | "whatsapp">("preferences");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [backup, setBackup] = useState<BackupStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const { mode, setMode, resolved } = useTheme();
  const { refresh } = useSession();
  const canEdit = session.actions.includes("grant.manage");
  const canBackup = session.actions.includes("backup.admin");
  const bands = policy?.bands && policy.bands.length >= 2 ? policy.bands : null;
  const whatsapp = useWhatsappSession({ enabled: canEdit && tab === "whatsapp" });
  const settingsTabs = canEdit
    ? (["preferences", "appearance", "policy", "curriculum", "operations", "whatsapp"] as const)
    : (["preferences", "appearance", "policy", "curriculum", "operations"] as const);

  function loadBackup() {
    if (!canBackup) return Promise.resolve();
    return api<BackupStatus>("/api/v1/ops/backup")
      .then(setBackup)
      .catch((reason: Error) => setError(reason.message));
  }

  useEffect(() => {
    Promise.all([
      api<Policy>("/api/v1/policies/active").then(setPolicy),
      loadBackup(),
    ])
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setLoading(false));
  }, []);

  const tabLabels: Record<(typeof settingsTabs)[number], string> = {
    preferences: "Institute",
    appearance: "Appearance",
    policy: "Academic policy",
    curriculum: "Curriculum",
    operations: "Operations",
    whatsapp: "WhatsApp",
  };

  return (
    <SettingsLayout
      eyebrow="Administration"
      title="Settings"
      actions={canEdit && policy ? (
        <div className="icon-actions">
          <button type="button" onClick={() => setEditing(true)} aria-label="Edit settings" title="Edit"><Icon name="edit" /></button>
        </div>
      ) : null}
      nav={settingsTabs.map((key) => (
        <button
          key={key}
          type="button"
          className={tab === key ? "settings-nav-item is-current" : "settings-nav-item"}
          aria-current={tab === key ? "page" : undefined}
          onClick={() => setTab(key)}
        >
          {tabLabels[key]}
        </button>
      ))}
    >
      {error ? <p className="error" role="alert">{error}</p> : null}
      {loading ? <p>Loading settings…</p> : null}
      {tab === "preferences" ? (
        <dl className="facts">
          {(bands || []).map((item) => (
            <div key={item.key || item.name}>
              <dt>{item.color ? <span className="band-swatch" style={{ background: item.color }} aria-hidden="true" /> : null}{item.name}</dt>
              <dd>{item.phrase}</dd>
            </div>
          ))}
          <div>
            <dt>Ranking</dt>
            <dd>{rankingLabel(policy?.ranking)}</dd>
          </div>
          <div>
            <dt>Blank mark</dt>
            <dd>Missing, never zero</dd>
          </div>
          <div>
            <dt>Typed zero</dt>
            <dd>A real score</dd>
          </div>
          <div className="span-2">
            <dt>Absence</dt>
            <dd>No percentage and no rank</dd>
          </div>
          <div className="span-2">
            <dt>Timezone</dt>
            <dd><TimezoneField initial={session.institute.timezone || "Asia/Kolkata"} canEdit={canEdit} /></dd>
          </div>
          <div className="span-2">
            <dt>Enquiry import files</dt>
            <dd>Source files and error reports are kept for 30 days, then they expire. The enquiries created from them stay.</dd>
          </div>
        </dl>
      ) : null}
      {tab === "appearance" ? (
        <dl className="facts">
          <div className="span-2">
            <dt>Theme</dt>
            <dd>
              <label className="theme-preference">
                <span className="sr-only">Theme</span>
                <select
                  aria-label="Theme"
                  value={mode}
                  onChange={(event) => setMode(event.target.value as ThemeMode)}
                >
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                  <option value="high-contrast">High contrast</option>
                  <option value="system">System ({resolved === "dark" ? "dark" : "light"})</option>
                </select>
              </label>
              <p className="meta">Applies on this device. Also available from the top bar. System follows the computer appearance setting.</p>
            </dd>
          </div>
          <div className="span-2">
            <dt>Institute accent</dt>
            <dd>
              <AccentField
                initial={session.institute.accent || ""}
                canEdit={canEdit}
                onSaved={async () => {
                  await refresh();
                }}
              />
              <p className="meta">Shared brand colour for this institute. Ignored in high contrast.</p>
            </dd>
          </div>
        </dl>
      ) : null}
      {tab === "policy" && policy ? (
        <>
          <dl className="facts">
            <div>
              <dt>Policy version</dt>
              <dd>{policy.version}</dd>
            </div>
            <div>
              <dt>Percentage</dt>
              <dd>Score divided by maximum</dd>
            </div>
            <div>
              <dt>Display</dt>
              <dd>Two decimals</dd>
            </div>
            <div>
              <dt>Ranking value</dt>
              <dd>Unrounded</dd>
            </div>
            <div>
              <dt>Aggregate</dt>
              <dd>{aggregateLabel(policy.aggregate)}</dd>
            </div>
            <div>
              <dt>Attempts</dt>
              <dd>Latest published attempt</dd>
            </div>
            <div>
              <dt>Self-publication</dt>
              <dd>{policy.self_publication ? "On" : "Off"}</dd>
            </div>
            <div>
              <dt>Passing threshold</dt>
              <dd className={policy.passing_threshold == null ? "is-empty" : undefined}>
                {policy.passing_threshold == null ? "Not set" : `${percentText(policy.passing_threshold)}%`}
              </dd>
            </div>
          </dl>
          <p className="meta">The total adds the scores and divides by the sum of the maxima. Drafts stay off cards and academic views until they are published. A published correction keeps the earlier score.</p>
        </>
      ) : null}
      {tab === "curriculum" ? (
        <>
          <CurriculumKinds canEdit={session.actions.includes("catalog.manage")} />
          <p className="meta">Exam types are managed on each course under Assessment types.</p>
        </>
      ) : null}
      {tab === "operations" ? (
        <dl className="facts">
          <div>
            <dt>Deployment</dt>
            <dd>{session.deployment_mode === "cloud" ? "Cloud" : "Local"}</dd>
          </div>
          <div>
            <dt>Database</dt>
            <dd>This install only</dd>
          </div>
          <div className="span-2">
            <dt>Academic access</dt>
            <dd>These settings do not grant it</dd>
          </div>
          {canBackup ? (
            <div className="span-2">
              <dt>Local backup</dt>
              <dd>{backup?.hint || "Choose a folder and file name each time you back up."}</dd>
            </div>
          ) : null}
          {session.actions.includes("audit.view") ? (
            <div className="span-2">
              <dt>History</dt>
              <dd><Link to="/audit">Audit</Link></dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {tab === "operations" && canBackup ? (
        <div className="title-row">
          <div>
            <h2>Backup and restore</h2>
            <p>Save an encrypted zip wherever you choose. Restore replaces everything on this install, including accounts.</p>
          </div>
          <div className="actions">
            <Button onClick={() => setBackingUp(true)}>Back up now</Button>
            <Button variant="quiet" onClick={() => setRestoring(true)}>Restore…</Button>
          </div>
        </div>
      ) : null}
      {tab === "operations" && canEdit ? (
        <div className="title-row">
          <div>
            <h2>Factory reset</h2>
            <p>Remove the institute, people, courses, marks, and uploaded files. Setup starts again from the beginning.</p>
          </div>
          <Button variant="destructive" onClick={() => setResetting(true)}>Factory reset</Button>
        </div>
      ) : null}
      {tab === "whatsapp" && canEdit ? (
        <div className="whatsapp-settings">
          <section className="whatsapp-card">
            <div className="whatsapp-card-head">
              <div>
                <h2>Connection</h2>
                <p className="meta">
                  {session.deployment_mode === "cloud"
                    ? "WhatsApp send needs the local desktop host. Cloud-only installs cannot link a phone here."
                    : "Link one WhatsApp account for the institute. Connect or disconnect here; scholarship send reuses this session."}
                </p>
              </div>
            </div>
            <WhatsappStatusBadge
              connected={whatsapp.connected}
              unavailable={whatsapp.unavailable || session.deployment_mode === "cloud"}
              busy={whatsapp.busy}
              error={whatsapp.error}
              canManage={canEdit}
              onConnect={() => whatsapp.connect()}
              onDisconnect={() => {
                void (async () => {
                  const ok = await askConfirm({
                    title: "Disconnect WhatsApp?",
                    message: "Disconnect WhatsApp for this institute? Sends will need a new QR scan.",
                    confirmLabel: "Disconnect",
                    destructive: true,
                  });
                  if (ok) whatsapp.disconnect();
                })();
              }}
            />
          </section>

          <section className="whatsapp-card">
            <div className="whatsapp-card-head">
              <div>
                <h2>Message templates</h2>
                <p className="meta">
                  Separate copy for qualified and not-qualified scholarship results. Style, wording, and {"{{office_phone}}"} are editable; parameter names stay fixed.
                </p>
              </div>
            </div>
            <WhatsappProfileEditor />
          </section>

          <WhatsappConnectDialog
            open={whatsapp.dialogOpen}
            canRefresh={canEdit}
            paths={whatsapp.paths}
            onClose={whatsapp.closeDialog}
            onConnected={whatsapp.handleConnected}
          />
        </div>
      ) : null}
      {backingUp ? (
        <BackupDialog
          onClose={() => setBackingUp(false)}
          onDone={async () => {
            setBackingUp(false);
            await loadBackup();
          }}
        />
      ) : null}
      {restoring ? (
        <RestoreDialog
          onClose={() => setRestoring(false)}
          onDone={() => {
            window.location.replace("/");
          }}
        />
      ) : null}
      {resetting ? <FactoryReset onClose={() => setResetting(false)} /> : null}
      {editing && policy ? (
        <PolicyForm
          policy={policy}
          onClose={() => setEditing(false)}
          onSaved={(next) => {
            const count = next.published_on_earlier_version ?? 0;
            const sheets = count === 1 ? "1 published marksheet stays" : `${count} published marksheets stay`;
            setPolicy(next);
            notify(`Saved as policy version ${next.version}. ${sheets} on an earlier version. Academic views use these rules.`);
            setEditing(false);
          }}
        />
      ) : null}
    </SettingsLayout>
  );
}
