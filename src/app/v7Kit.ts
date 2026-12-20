import { isFlagOn } from "../flags";
/**
 * Screens rebuilt for v7 so far. Every other route keeps the v6/legacy shell until it is
 * migrated, so v7 can be turned off (or a screen rolled back) by one flag.
 */
export type V7Screen = "not-found" | "kit" | "atlas" | "today" | "study" | "focus" | "review" | "review-run" | "review-done" | "practice" | "tasks" | "close-day" | "calendar" | "path" | "paths" | "checkpoint" | "tutor" | "pad" | "session" | "cards" | "card" | "inbox" | "plan-proposal" | "progress" | "log" | "settings" | "sign-in" | "welcome" | "week" | "money" | "life";
export const V7_DETAIL_SCREENS: ReadonlySet<V7Screen> = new Set([
  "path", "checkpoint", "card", "session", "plan-proposal", "tutor", "focus", "close-day", "review-run", "review-done", "pad",
]);
const hashLocation = () => {
  if (typeof location === "undefined") return { path: "", search: "" };
  const raw = location.hash.replace(/^#/, ""), at = raw.indexOf("?");
  return at < 0 ? { path: raw, search: "" } : { path: raw.slice(0, at), search: raw.slice(at) };
};
/** Which v7 screen owns a route, regardless of the flag. */
export function v7ScreenFor(path: string, _search = ""): V7Screen | null {
  if (/^\/life(?:\/(?:activity|mail|money|web|memory|browser|weekly))?$/.test(path)) return "life";
  if (path === "/money" || path.startsWith("/money/")) return "money";
  if (path === "/kit") return "kit";
  if (path === "/atlas") return "atlas";
  if (path === "/" || path === "") return "today";
  if (path === "/focus") return "focus";
  if (path === "/study") return "study";
  if (path === "/review") return "review";
  if (path === "/practice") return "practice";
  if (path === "/tasks") return "tasks";
  if (path === "/today/close") return "close-day";
  if (path === "/review/run") return "review-run";
  if (path === "/review/done") return "review-done";
  // Day, Week, Month and Agenda are all v7; an unknown view falls back to Day.
  if (path === "/calendar") return "calendar";
  if (/^\/p\/[^/]+$/.test(path)) return "path";
  if (path === "/projects" || path === "/projects/new") return "paths";
  if (/^\/p\/[^/]+\/cp\/[^/]+$/.test(path)) return "checkpoint";
  if (/^\/p\/[^/]+(?:\/cp\/[^/]+)?\/tutor$/.test(path)) return "tutor";
  if (/^\/pad(?:\/[^/]+)?$/.test(path)) return "pad";
  if (/^\/s\/[^/]+\/[^/]+$/.test(path)) return "session";
  if (path === "/cards") return "cards";
  if (/^\/cards\/[^/]+$/.test(path)) return "card";
  if (path === "/more") return "life";
  if (path === "/insights" || path === "/insights/life") return "progress";
  if (path === "/log") return "log";
  if (path === "/week") return "week";
  if (path === "/settings") return "settings";
  if (path === "/sign-in") return "sign-in";
  if (path === "/welcome") return "welcome";
  if (path === "/proposals") return "inbox";
  if (/^\/proposals\/[^/]+$/.test(path)) return "plan-proposal";
  return null;
}
export function v7Screen(path?: string, search?: string): V7Screen | null {
  if (!isFlagOn("v7Shell")) return null;
  const current = hashLocation();
  const screen = v7ScreenFor(path ?? current.path, search ?? (path === undefined ? current.search : ""));
  if (screen === "money" && !isFlagOn("money")) return null;
  return screen === "pad" && !isFlagOn("padLocal") ? null : screen;
}
export function isV7Route(path?: string, search?: string): boolean {
  return v7Screen(path, search) !== null;
}
/** The kit gallery check, kept for existing callers. */
export function isV7Kit(path = hashLocation().path): boolean {
  return path === "/kit" && isFlagOn("v7Shell");
}
