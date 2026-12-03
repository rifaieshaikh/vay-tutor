import { FormEvent, useState } from "react";
import { api } from "../api";
import { AuthLayout } from "../layouts/PageShells";
import { Button, Text } from "../ui";

export function SetupPage({ onReady }: { onReady: () => Promise<void> }) {
  const [error, setError] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    const form = new FormData(event.currentTarget);
    try {
      const created = await api<{ recovery_codes: string[] }>("/api/v1/bootstrap", {
        method: "POST",
        body: JSON.stringify({
          institute_name: form.get("institute_name"),
          institute_code: form.get("institute_code"),
          admin_name: form.get("admin_name"),
          admin_email: form.get("admin_email"),
          admin_password: form.get("admin_password"),
        }),
      });
      setCodes(created.recovery_codes);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Setup failed.");
    } finally {
      setPending(false);
    }
  }

  if (codes.length) {
    return (
      <AuthLayout>
      <section className="panel narrow">
        <Text role="pageTitle">Save these recovery codes</Text>
        <p>Each code works once if the administrator password is lost. They are not shown again.</p>
        <ul className="codes">
          {codes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ul>
        <Button onClick={() => onReady()}>Continue</Button>
      </section>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
    <section className="panel narrow">
      <Text role="eyebrow">First-time setup</Text>
      <Text role="pageTitle">Create the institute</Text>
      <form onSubmit={submit}>
        <label>
          Institute name
          <input name="institute_name" defaultValue="IAM" required />
        </label>
        <label>
          Institute code
          <input name="institute_code" defaultValue="IAM" required />
        </label>
        <label>
          Administrator name
          <input name="admin_name" required />
        </label>
        <label>
          Username
          <input name="admin_email" type="text" autoComplete="username" required />
        </label>
        <label>
          Password
          <input name="admin_password" type="password" autoComplete="new-password" required />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <Button type="submit" pending={pending} pendingLabel="Creating…">Create institute</Button>
      </form>
    </section>
    </AuthLayout>
  );
}
