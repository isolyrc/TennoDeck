// The three looks. Colours live in styles.css; these few are for the previews in Settings.
import { useEffect } from "react";
import { local } from "./local";
import { useStored } from "./store";

export type Theme = "classic" | "midnight" | "light";
export const THEMES: { id: Theme; name: string; about: string; bg: string; panel: string; line: string; text: string; gold: string }[] = [
  { id: "classic", name: "Classic", about: "Dark blue-grey", bg: "#0c1016", panel: "#141a23", line: "#242d3b", text: "#8b95a7", gold: "#d4af6a" },
  { id: "midnight", name: "Midnight", about: "Nearly black, softer", bg: "#060708", panel: "#0d0f12", line: "#21252b", text: "#888f9b", gold: "#c9a662" },
  { id: "light", name: "Light", about: "Warm white", bg: "#f3f1ec", panel: "#ffffff", line: "#ddd8cd", text: "#5f6673", gold: "#85600f" },
];

export function useTheme() {
  const [stored, set, ready] = useStored<Theme>("theme", "classic");
  const theme = THEMES.some((t) => t.id === stored) ? stored : "classic";
  return { theme, ready, set: (t: Theme) => { set(t); local("POST", "/local/app", { theme: t }).catch(() => {}); } }; // the window's title bar follows
}
/** Mount once in App. */
export function useApplyTheme() {
  const { theme, ready } = useTheme();
  useEffect(() => { if (ready) document.documentElement.dataset.theme = theme; }, [theme, ready]);
}
