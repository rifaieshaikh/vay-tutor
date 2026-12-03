import { ReactNode } from "react";
import { Link } from "react-router-dom";
import { EmptyState, Text } from "../ui";

export function AuthLayout({ children }: { children: ReactNode }) {
  return <main className="auth-layout">{children}</main>;
}

export function RouteUnavailable({
  eyebrow,
  title,
  message,
  returnTo,
  returnLabel = "Go back",
}: {
  eyebrow?: string;
  title: string;
  message: string;
  returnTo: string;
  returnLabel?: string;
}) {
  return (
    <RegisterPage eyebrow={eyebrow} title={title}>
      <EmptyState action={<Link className="button secondary" to={returnTo}>{returnLabel}</Link>}>
        {message}
      </EmptyState>
    </RegisterPage>
  );
}

export function RegisterPage({
  eyebrow,
  title,
  actions,
  toolbar,
  children,
  className,
  busy,
}: {
  eyebrow?: string;
  title?: ReactNode;
  actions?: ReactNode;
  toolbar?: ReactNode;
  children: ReactNode;
  className?: string;
  busy?: boolean;
}) {
  const showHead = Boolean(eyebrow || title || actions);
  return (
    <section className={className ? `panel wide ${className}` : "panel wide"} aria-busy={busy}>
      {showHead ? (
        <header className="page-head">
          <div>
            {eyebrow ? <Text role="eyebrow">{eyebrow}</Text> : null}
            {title ? <Text role="pageTitle">{title}</Text> : null}
          </div>
          {actions ? <div className="actions">{actions}</div> : null}
        </header>
      ) : null}
      {toolbar}
      {children}
    </section>
  );
}

export function RecordPage({
  eyebrow,
  title,
  lead,
  media,
  status,
  actions,
  menu,
  summary,
  tabs,
  back,
  children,
  className,
  busy,
}: {
  eyebrow?: string;
  title: ReactNode;
  lead?: ReactNode;
  media?: ReactNode;
  status?: { label: string; tone: string };
  actions?: ReactNode;
  menu?: ReactNode;
  summary?: ReactNode;
  tabs?: ReactNode;
  back?: ReactNode;
  children: ReactNode;
  className?: string;
  busy?: boolean;
}) {
  const titleBlock = (
    <>
      {eyebrow ? <Text role="eyebrow">{eyebrow}</Text> : null}
      <div className="record-title-row">
        <Text role="pageTitle">{title}</Text>
        {status ? <span className={`status-pill is-${status.tone}`}>{status.label}</span> : null}
      </div>
      {lead}
    </>
  );
  const showTools = Boolean(actions || menu);
  return (
    <section className={className ? `panel wide record-page ${className}` : "panel wide record-page"} aria-busy={busy}>
      {back ? <div className="record-back">{back}</div> : null}
      <header className="page-head">
        {media ? (
          <div className="student-identity">
            {media}
            <div>{titleBlock}</div>
          </div>
        ) : (
          <div>{titleBlock}</div>
        )}
        {showTools ? (
          <div className="actions">
            {actions}
            {menu ? <div className="record-actions">{menu}</div> : null}
          </div>
        ) : null}
      </header>
      {summary}
      {tabs}
      {children}
    </section>
  );
}

export function WizardPage({
  eyebrow,
  title,
  lead,
  actions,
  steps,
  children,
  className,
  busy,
}: {
  eyebrow?: string;
  title: ReactNode;
  lead?: ReactNode;
  actions?: ReactNode;
  steps?: ReactNode;
  children: ReactNode;
  className?: string;
  busy?: boolean;
}) {
  return (
    <section className={className ? `panel wide ${className}` : "panel wide"} aria-busy={busy}>
      <header className="page-head">
        <div>
          {eyebrow ? <Text role="eyebrow">{eyebrow}</Text> : null}
          <Text role="pageTitle">{title}</Text>
          {lead}
        </div>
        {actions ? <div className="actions">{actions}</div> : null}
      </header>
      {steps}
      {children}
    </section>
  );
}

export function SettingsLayout({
  eyebrow,
  title = "Settings",
  actions,
  nav,
  children,
}: {
  eyebrow?: string;
  title?: string;
  actions?: ReactNode;
  nav: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="panel wide settings-layout">
      <header className="page-head">
        <div>
          {eyebrow ? <Text role="eyebrow">{eyebrow}</Text> : null}
          <Text role="pageTitle">{title}</Text>
        </div>
        {actions ? <div className="actions">{actions}</div> : null}
      </header>
      <div className="settings-frame">
        <nav className="settings-nav" aria-label="Settings sections">
          {nav}
        </nav>
        <div className="settings-section">{children}</div>
      </div>
    </section>
  );
}
