import { ReactNode, useEffect, useRef } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { api, Session } from "../api";
import { contextSearch } from "../context";
import { PrimaryNav, QuickNav } from "../navigation";
import { ThemeMode, useTheme } from "../theme/ThemeProvider";
import { Button, ContextBar, hasUnsavedChanges, requestDiscard } from "../ui";
import { pageOrientation, useRecordTitle } from "../orientation";

export function Shell({
  session,
  onChange,
  children,
}: {
  session: Session;
  onChange: () => Promise<void>;
  children: ReactNode;
}) {
  const headerRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const record = useRecordTitle();
  const search = contextSearch(params).toString();
  const { mode, setMode, resolved } = useTheme();
  const showScope = pathname !== "/settings";

  useEffect(() => {
    document.title = `${pageOrientation(pathname, record).title} · Vay Tutor`;
  }, [pathname, record]);

  async function logout() {
    if (!(await requestDiscard(hasUnsavedChanges()))) return;
    await api("/api/v1/auth/logout", { method: "POST" });
    await onChange();
  }

  return (
    <div className="app">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="topbar" ref={headerRef}>
        <div className="topbar-row">
          <Button ref={menuRef} variant="secondary" className="menu" aria-controls="primary-nav">
            Menu
          </Button>
          <div className="topbar-title">
            <p className="eyebrow">Vay Tutor</p>
            <strong>{session.institute.name}</strong>
          </div>
          <div className="topbar-actions">
            {showScope ? <ContextBar /> : null}
            <label className="theme-toggle">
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
            <QuickNav session={session} search={search} />
            <Button variant="text" onClick={() => { void logout(); }}>
              Sign out
            </Button>
          </div>
        </div>
      </header>
      <div className="frame">
        <PrimaryNav session={session} search={search} headerRef={headerRef} mainRef={mainRef} menuRef={menuRef} />
        <main id="main-content" ref={mainRef} tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}
