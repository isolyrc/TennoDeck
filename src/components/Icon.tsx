// Line icons for the side menu.
const PATHS = {
  now: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M15.5 8.5l-2 5-5 2 2-5z",
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  market: "M4 8h15l-4-4M20 16H5l4 4",
  box: "M12 3 4 7v10l8 4 8-4V7zM4 7l8 4 8-4M12 11v10",
  riven: "M12 2 20 12 12 22 4 12zM12 7l4 5-4 5-4-5z",
  update: "M12 3v12M7 10l5 5 5-5M5 21h14",
  gear: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M10.3 3h3.4l.5 2.6 1.9 1.1 2.5-.9 1.7 3-2 1.7v2.2l2 1.7-1.7 3-2.5-.9-1.9 1.1-.5 2.6h-3.4l-.5-2.6-1.9-1.1-2.5.9-1.7-3 2-1.7v-2.2l-2-1.7 1.7-3 2.5.9 1.9-1.1z",
  relic: "M8 3h8l3 5-7 13L5 8zM5 8h14M12 21 9 8l3-5 3 5z",
  note: "M14 3H6v18h12V7zM14 3v4h4M9 12h6M9 16h4",
};
export type IconName = keyof typeof PATHS;
export default function Icon({ name }: { name: IconName }) {
  return <svg className="ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={PATHS[name]} /></svg>;
}
