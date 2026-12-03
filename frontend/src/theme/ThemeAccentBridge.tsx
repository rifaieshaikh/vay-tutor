import { useEffect } from "react";
import { useSession } from "../app/SessionProvider";
import { useTheme } from "./ThemeProvider";

/** Keeps ThemeProvider institute accent in sync with the signed-in session. */
export function ThemeAccentBridge() {
  const { session } = useSession();
  const { setAccent } = useTheme();
  const accent = session?.institute.accent ?? null;

  useEffect(() => {
    setAccent(accent);
  }, [accent, setAccent]);

  return null;
}
