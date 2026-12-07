import { CSSProperties, MouseEvent, ReactNode, RefObject } from "react";
import { Link } from "react-router-dom";

export type RegisterCardTone =
  | "open"
  | "needs"
  | "ready"
  | "enrolled"
  | "active"
  | "overdue"
  | "closed"
  | "draft"
  | "submitted"
  | "published"
  | "archived"
  | "historical";

const TONE_ALIAS: Record<string, RegisterCardTone> = {
  archived: "closed",
  historical: "closed",
  draft: "open",
  submitted: "needs",
  published: "ready",
};

export function registerCardTone(tone?: string): RegisterCardTone | undefined {
  if (!tone) return undefined;
  if (tone in TONE_ALIAS) return TONE_ALIAS[tone];
  return tone as RegisterCardTone;
}

export function RegisterCard({
  to,
  tone,
  status,
  title,
  line,
  meta,
  footer,
  className,
  style,
  onClick,
}: {
  to: string;
  tone?: string;
  status?: ReactNode;
  title: ReactNode;
  line?: ReactNode;
  meta?: ReactNode;
  footer?: ReactNode;
  className?: string;
  style?: CSSProperties;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const resolved = registerCardTone(tone) || "open";
  const classes = ["person-card", className].filter(Boolean).join(" ");
  return (
    <Link className={classes} data-tone={resolved} to={to} style={style} onClick={onClick}>
      {status ? <span className="person-card-status">{status}</span> : null}
      <strong className="person-card-name">{title}</strong>
      {line ? <span className="person-card-course">{line}</span> : null}
      {meta ? <span className="person-card-contact">{meta}</span> : null}
      {footer ? <span className="person-card-next">{footer}</span> : null}
    </Link>
  );
}

export function RegisterCardGrid({
  children,
  viewportRef,
  empty,
}: {
  children?: ReactNode;
  viewportRef?: RefObject<HTMLDivElement | null>;
  empty?: boolean;
}) {
  return (
    <div className="person-card-viewport" ref={viewportRef}>
      {!empty && children ? <ul className="person-card-grid">{children}</ul> : null}
    </div>
  );
}
