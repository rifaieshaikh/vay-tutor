export type StatusTone = "active" | "archived" | "historical" | "draft" | "submitted" | "published";

export type StatusInfo = { label: string; tone: StatusTone };

export function catalogStatus(row: { archived?: boolean; closed?: boolean }): StatusInfo {
  if (row.archived && row.closed) return { label: "Archived, closed", tone: "archived" };
  if (row.archived) return { label: "Archived", tone: "archived" };
  if (row.closed) return { label: "Closed", tone: "historical" };
  return { label: "Current", tone: "active" };
}

export function courseStatus(row: { archived?: boolean }): StatusInfo {
  return row.archived ? { label: "Archived", tone: "archived" } : { label: "Active", tone: "active" };
}

export function assessmentStatus(status?: string | null): StatusInfo {
  const key = (status || "draft").toLowerCase();
  if (key === "published") return { label: "Published", tone: "published" };
  if (key === "submitted") return { label: "Submitted", tone: "submitted" };
  return { label: key === "draft" ? "Draft" : key.slice(0, 1).toUpperCase() + key.slice(1), tone: "draft" };
}
