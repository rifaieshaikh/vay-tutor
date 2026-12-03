import { createElement, HTMLAttributes, ReactNode } from "react";

export type TextRole = "pageTitle" | "section" | "subsection" | "body" | "label" | "meta" | "eyebrow";

const ROLE_TAG: Record<TextRole, "h1" | "h2" | "h3" | "p" | "span"> = {
  pageTitle: "h1",
  section: "h2",
  subsection: "h3",
  body: "p",
  label: "span",
  meta: "p",
  eyebrow: "p",
};

const ROLE_CLASS: Record<TextRole, string> = {
  pageTitle: "page-title-text",
  section: "section-title-text",
  subsection: "subsection-title-text",
  body: "",
  label: "field-label",
  meta: "meta",
  eyebrow: "eyebrow",
};

export function Text({
  role = "body",
  children,
  className = "",
  ...rest
}: { role?: TextRole; children: ReactNode; className?: string } & HTMLAttributes<HTMLElement>) {
  const classes = [ROLE_CLASS[role], className].filter(Boolean).join(" ");
  return createElement(ROLE_TAG[role], { className: classes || undefined, ...rest }, children);
}
