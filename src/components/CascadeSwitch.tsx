import { isDesktopApp } from "../lib/alerts";
import { CASCADE_ALERT, CASCADE_SEEN } from "../lib/cascade";
import { setStored, useStored } from "../lib/store";
import Switch from "./Switch";

/** `visible`: the ones already on the page, so turning it on doesn't announce those. */
export default function CascadeSwitch({ visible }: { visible?: string[] }) {
  const [on, setOn] = useStored<boolean>(CASCADE_ALERT, false);
  return <Switch on={on} label="Tell me when a Steel Path Cascade starts" onChange={(v) => {
    if (v && visible) setStored(CASCADE_SEEN, visible);
    if (v && !isDesktopApp && "Notification" in window) Notification.requestPermission();
    setOn(v);
  }} />;
}
