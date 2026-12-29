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
 * Follows a link to an app, as a press on it does, and says whether it did. The browser lets a page do
 * it for a moment after a press.
 */
export const follow = (href: string): boolean => {
  const { userActivation } = navigator as Partial<Navigator>;
  if (userActivation?.isActive !== true) return false;
  if (href.startsWith("https:")) {
    const rel = "noopener noreferrer";
    Object.assign(document.createElement("a"), { href, rel, target: "_blank" }).click();
  } else {
    location.href = href;
  }
  return true;
};
