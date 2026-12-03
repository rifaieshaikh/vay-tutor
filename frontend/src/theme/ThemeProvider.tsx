import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";

export type ThemeMode = "light" | "dark" | "high-contrast" | "system";
export type ResolvedTheme = "light" | "dark" | "high-contrast";

const STORAGE_KEY = "vay.theme";

type ThemeContextValue = {
  mode: ThemeMode;
  resolved: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
  accent: string | null;
  setAccent: (accent: string | null) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readStoredMode(): ThemeMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "high-contrast" || raw === "system") return raw;
  } catch {
    // Storage may be blocked.
  }
  return "light";
}

function systemTheme(): "light" | "dark" {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = Number.parseInt(match[1], 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

function relativeLuminance({ r, g, b }: { r: number; g: number; b: number }) {
  const channel = (value: number) => {
    const s = value / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(a: string, b: string) {
  const left = hexToRgb(a);
  const right = hexToRgb(b);
  if (!left || !right) return 0;
  const l1 = relativeLuminance(left);
  const l2 = relativeLuminance(right);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function mix(hex: string, toward: string, amount: number) {
  const from = hexToRgb(hex);
  const to = hexToRgb(toward);
  if (!from || !to) return hex;
  const mixChannel = (a: number, b: number) => Math.round(a + (b - a) * amount);
  const r = mixChannel(from.r, to.r);
  const g = mixChannel(from.g, to.g);
  const b = mixChannel(from.b, to.b);
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function applyAccent(accent: string | null, resolved: ResolvedTheme) {
  const root = document.documentElement;
  if (!accent || resolved === "high-contrast") {
    root.style.removeProperty("--accent");
    root.style.removeProperty("--accent-strong");
    root.style.removeProperty("--accent-soft");
    root.style.removeProperty("--on-accent");
    return;
  }
  const surface = resolved === "dark" ? "#1a222c" : "#ffffff";
  const onAccent = contrastRatio("#ffffff", accent) >= 4.5 ? "#ffffff" : "#1c2430";
  if (contrastRatio(accent, surface) < 3) {
    root.style.removeProperty("--accent");
    root.style.removeProperty("--accent-strong");
    root.style.removeProperty("--accent-soft");
    root.style.removeProperty("--on-accent");
    return;
  }
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--accent-strong", mix(accent, "#000000", 0.28));
  root.style.setProperty("--accent-soft", mix(accent, surface, 0.85));
  root.style.setProperty("--on-accent", onAccent);
}

function resolveMode(mode: ThemeMode, system: "light" | "dark"): ResolvedTheme {
  if (mode === "system") return system;
  return mode;
}

export function ThemeProvider({ children, accent: accentProp = null }: { children: ReactNode; accent?: string | null }) {
  const [mode, setModeState] = useState<ThemeMode>(() => (typeof window === "undefined" ? "light" : readStoredMode()));
  const [accent, setAccent] = useState<string | null>(accentProp);
  const [system, setSystem] = useState<"light" | "dark">(() => (typeof window === "undefined" ? "light" : systemTheme()));

  useEffect(() => {
    setAccent(accentProp);
  }, [accentProp]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setSystem(media.matches ? "dark" : "light");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const resolved = resolveMode(mode, system);

  useEffect(() => {
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved === "dark" ? "dark" : "light";
    applyAccent(accent, resolved);
  }, [resolved, accent]);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Preference still applies in memory.
    }
  }, []);

  const value = useMemo(
    () => ({ mode, resolved, setMode, accent, setAccent }),
    [mode, resolved, setMode, accent],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme must be used within ThemeProvider");
  return value;
}
