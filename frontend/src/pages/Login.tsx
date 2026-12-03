import { FormEvent, useState } from "react";
import { api } from "../api";
import { AuthLayout } from "../layouts/PageShells";
import { Button, Icon, Text } from "../ui";

type LoginResult = { verification?: string; challenge?: string };

export function LoginPage({ onReady }: { onReady: () => Promise<void> }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [challenge, setChallenge] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [recovery, setRecovery] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    const form = new FormData(event.currentTarget);
    try {
      const result = await api<LoginResult>("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email: form.get("email"),
          password: form.get("password"),
        }),
      });
      if (result.verification === "totp" && result.challenge) {
        setChallenge(result.challenge);
        return;
      }
      await onReady();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Sign-in failed.");
    } finally {
      setPending(false);
    }
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    const form = new FormData(event.currentTarget);
    try {
      await api("/api/v1/auth/login/verify", {
        method: "POST",
        body: JSON.stringify({ challenge, code: form.get("code") }),
      });
      await onReady();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Sign-in failed.";
      if (message.includes("expired") || message.includes("later")) setChallenge("");
      setError(message);
    } finally {
      setPending(false);
    }
  }

  async function back() {
    const current = challenge;
    setChallenge("");
    setError("");
    if (current) {
      await api("/api/v1/auth/login/cancel", { method: "POST", body: JSON.stringify({ challenge: current }) }).catch(() => undefined);
    }
  }

  async function redeem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    const form = new FormData(event.currentTarget);
    try {
      await api("/api/v1/auth/recovery/redeem", {
        method: "POST",
        body: JSON.stringify({
          email: form.get("email"),
          recovery_code: form.get("recovery_code"),
          new_password: form.get("new_password"),
        }),
      });
      await onReady();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not use that recovery code.");
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthLayout>
    <section className="panel narrow">
      <Text role="eyebrow">Vay Tutor</Text>
      <Text role="pageTitle">Sign in</Text>
      {challenge ? (
        <form onSubmit={verify}>
          <p>Enter the current authentication code for this account.</p>
          <label>
            Authentication code
            <input name="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus />
          </label>
          {error ? <p className="error" role="alert">{error}</p> : null}
          <div className="dialog-actions">
            <Button variant="secondary" onClick={back}>Back</Button>
            <Button type="submit" pending={pending} pendingLabel="Checking…">Continue</Button>
          </div>
        </form>
      ) : recovery ? (
        <form onSubmit={redeem}>
          <p>A recovery code replaces the password and signs you in. Ask an administrator if you do not have one.</p>
          <label>
            Username
            <input name="email" type="text" autoComplete="username" required />
          </label>
          <label>
            Recovery code
            <input name="recovery_code" autoComplete="one-time-code" required />
          </label>
          <label>
            New password
            <input name="new_password" type="password" autoComplete="new-password" required />
          </label>
          {error ? <p className="error" role="alert">{error}</p> : null}
          <div className="dialog-actions">
            <Button variant="secondary" onClick={() => { setRecovery(false); setError(""); }}>Back</Button>
            <Button type="submit" pending={pending} pendingLabel="Saving…">Set password</Button>
          </div>
        </form>
      ) : (
        <form onSubmit={submit}>
          <label>
            Username
            <input name="email" type="text" autoComplete="username" required autoFocus />
          </label>
          <label>
            Password
            <span className="password-field">
              <input name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" required />
              <button type="button" className="password-toggle" aria-pressed={showPassword} aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((value) => !value)}>
                <Icon name={showPassword ? "view-off" : "view"} />
              </button>
            </span>
          </label>
          {error ? <p className="error" role="alert">{error}</p> : null}
          <Button type="submit" pending={pending} pendingLabel="Signing in…">Sign in</Button>
          <p><Button variant="quiet" onClick={() => { setRecovery(true); setError(""); }}>Use a recovery code</Button></p>
        </form>
      )}
    </section>
    </AuthLayout>
  );
}
