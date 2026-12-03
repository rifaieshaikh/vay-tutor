/** Single source for sidebar groups and Jump-to destinations. Breadcrumbs stay in orientation companion. */

export type NavIconName =
  | "dashboard" | "enquiry" | "admission" | "students" | "institute" | "course" | "batch"
  | "teacher" | "import" | "marksheet" | "ecr" | "card" | "views" | "access" | "audit" | "settings" | "forms"
  | "collapse" | "expand";

export type NavItem = {
  to: string;
  label: string;
  /** Session action required. Special: catalog.edit means catalog.correct OR catalog.manage. */
  action: string;
  end?: boolean;
  icon: NavIconName;
};

export type NavGroup = {
  id: string;
  label: string;
  icon: NavIconName;
  items: NavItem[];
};

export const NAV_GROUPS: NavGroup[] = [
  { id: "dashboard", label: "Dashboard", icon: "dashboard", items: [{ to: "/", label: "Dashboard", action: "dashboard.view", end: true, icon: "dashboard" }] },
  {
    id: "admissions",
    label: "Admissions",
    icon: "admission",
    items: [
      { to: "/students/enquiries", label: "Enquiries", action: "student.lookup", icon: "enquiry" },
      { to: "/students/admissions", label: "Applications", action: "student.lookup", icon: "admission" },
    ],
  },
  { id: "students", label: "Students", icon: "students", items: [{ to: "/students", label: "Students", action: "student.lookup", end: true, icon: "students" }] },
  {
    id: "academics",
    label: "Academics",
    icon: "institute",
    items: [
      { to: "/batches", label: "Batches", action: "student.lookup", icon: "batch" },
      { to: "/courses", label: "Courses", action: "student.lookup", icon: "course" },
      { to: "/institute", label: "Branches", action: "student.lookup", icon: "institute" },
    ],
  },
  { id: "staff", label: "Teachers", icon: "teacher", items: [{ to: "/teachers", label: "Teachers", action: "user.manage", icon: "teacher" }] },
  {
    id: "assessments",
    label: "Assessments",
    icon: "marksheet",
    items: [
      { to: "/ecr", label: "Exam register", action: "marksheet.view", icon: "ecr" },
      { to: "/marksheets", label: "Marksheets", action: "marksheet.view", icon: "marksheet" },
      { to: "/online-assessments", label: "Online assessments", action: "marksheet.view", icon: "marksheet" },
      { to: "/scholarship", label: "Scholarship exams", action: "scholarship.view", icon: "marksheet" },
    ],
  },
  {
    id: "reports",
    label: "Reports",
    icon: "views",
    items: [
      { to: "/cards", label: "Progress cards", action: "progress_card.view", end: true, icon: "card" },
      { to: "/views", label: "Academic performance", action: "dashboard.view", end: true, icon: "views" },
    ],
  },
  {
    id: "administration",
    label: "Administration",
    icon: "settings",
    items: [
      { to: "/access", label: "Users and access", action: "user.manage", icon: "access" },
      { to: "/forms", label: "Form questions", action: "catalog.edit", end: true, icon: "forms" },
      { to: "/audit", label: "Activity log", action: "audit.view", end: true, icon: "audit" },
      { to: "/settings", label: "Settings", action: "dashboard.view", end: true, icon: "settings" },
    ],
  },
];

export function actionAllowed(actions: string[], action: string) {
  if (action === "catalog.edit") return actions.includes("catalog.correct") || actions.includes("catalog.manage");
  return actions.includes(action);
}

export type JumpCommand = { id: string; label: string; hint: string; to: string };

export function jumpCommands(actions: string[], groups: NavGroup[]): JumpCommand[] {
  const pages = groups.flatMap((group) =>
    group.items
      .filter((item) => actionAllowed(actions, item.action))
      .map((item) => ({ id: item.to, label: item.label, hint: group.label, to: item.to })),
  );
  const extras: JumpCommand[] = [];
  if (actions.includes("student.manage")) {
    extras.push({ id: "action-new-admission", label: "New admission", hint: "Action · Admissions", to: "/students/admissions?new=1" });
  }
  if (actions.includes("scholarship.upload")) {
    extras.push({ id: "action-scholarship-import", label: "Import scholarship results", hint: "Action · Assessments", to: "/scholarship" });
  }
  return [...pages, ...extras];
}
