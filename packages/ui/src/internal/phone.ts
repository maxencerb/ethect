/** What is known of the phone that shows the page, and the one thing the page can do with its apps. */
import type { Device } from "./data.ts";

/** An iPad says that it is a Mac. No Mac has a screen that is touched. */
export const systemOf = ({ maxTouchPoints, userAgent }: Navigator): Device["system"] =>
  /Android/i.test(userAgent)
    ? "android"
    : /iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1)
      ? "ios"
      : "other";

/**
 * The scheme of a link as a browser reads it, which passes over the case, spaces and new lines. Empty
 * for a path of the page.
 */
export const schemeOf = (href: string): string =>
  URL.canParse(href) ? new URL(href).protocol : "";

/** What runs in the page, or is shown as a page of it: no app opens with it. */
const NOT_AN_APP = /^(?:javascript|vbscript|data|blob):$/;

/**
 * Follows a link to an app, as a press on it does, and says whether it did. The browser lets a page do
 * it for a moment after a press. The page draws no link to a script, and follows none here either.
 */
export const follow = (href: string): boolean => {
  const { userActivation } = navigator as Partial<Navigator>;
  const scheme = schemeOf(href);
  if (userActivation?.isActive !== true || NOT_AN_APP.test(scheme)) return false;
  if (scheme === "https:") {
    const rel = "noopener noreferrer";
    Object.assign(document.createElement("a"), { href, rel, target: "_blank" }).click();
  } else {
    location.href = href;
  }
  return true;
};
