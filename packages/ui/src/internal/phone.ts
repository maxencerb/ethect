/** What is known of the phone that shows the page, and the one thing the page can do with its apps. */
import { Result } from "effect";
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
const schemeOf = (href: string): string =>
  // not `URL.canParse`, which a phone of 2022 does not have
  Result.getOrElse(
    Result.try(() => new URL(href).protocol),
    () => "",
  );

/** What runs in the page, or is shown as a page of it: no app opens with it. */
const NOT_AN_APP = /^(?:javascript|vbscript|data|blob):$/;

/**
 * What a link to the page of somebody else has, or one to an app. A page opens beside this one. The scheme
 * of an app opens no page: a tab for it would stay empty. A link that opens neither goes nowhere.
 */
export const linkTo = (
  href: string,
): { readonly href?: string; readonly target?: string; readonly rel?: string } => {
  const scheme = schemeOf(href);
  if (NOT_AN_APP.test(scheme)) return {};
  return scheme === "https:" ? { href, target: "_blank", rel: "noopener noreferrer" } : { href };
};

/** Follows a link to an app, as a press on it does, and says whether it did. */
export const follow = (href: string): boolean => {
  const link = linkTo(href);
  if (link.href === undefined) return false;
  if (link.target === undefined) location.href = link.href;
  else Object.assign(document.createElement("a"), link).click();
  return true;
};

/** Whether the person pressed something a moment ago: a browser lets a page open an app then. */
export const isPressed = (): boolean =>
  (navigator as Partial<Navigator>).userActivation?.isActive === true;
