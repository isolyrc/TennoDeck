import { THEMES, useTheme } from "../lib/theme";

export default function ThemePicker() {
  const { theme, set } = useTheme();
  return (
    <div className="themes" role="radiogroup" aria-label="Theme">
      {THEMES.map((t) => (
        <button key={t.id} type="button" role="radio" aria-checked={theme === t.id} className={`theme${theme === t.id ? " on" : ""}`} onClick={() => set(t.id)}>
          <span className="swatch" style={{ background: t.bg }} aria-hidden="true">
            <i style={{ background: t.panel, borderColor: t.line }}><u style={{ background: t.gold }} /><u style={{ background: t.text }} /><u style={{ background: t.text }} /></i>
            <i style={{ background: t.panel, borderColor: t.line }}><u style={{ background: t.gold, width: "40%" }} /><u style={{ background: t.text }} /><u style={{ background: t.text, width: "70%" }} /></i>
          </span>
          <b>{t.name}</b><span className="muted small">{t.about}</span>
        </button>
      ))}
    </div>
  );
}
