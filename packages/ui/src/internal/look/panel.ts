import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { schemeOf } from "../phone.ts";
import type { Look, Placed } from "../props.ts";
import type { Language } from "../text/language.ts";
import { Icon, type IconName } from "./icons.ts";
import { part } from "./part.ts";

/** A message, by the name of what the person did. */
type Tagged = { readonly _tag: string };

/**
 * View: the root of a panel, which stays as what it shows changes. In a dialog the dialog has its
 * name; on its own it is a region of the page, named after its title.
 */
export const Panel = <M>(h: Html.H<M>, props: Look & Placed) =>
  h.section.class("ethect-part ethect-panel").attrs({
    ...part(props),
    "aria-labelledby": props.titleId === undefined ? h.id("title") : undefined,
  });

/**
 * View: what is shown at one moment. What comes after it slides in from the side, a way back from the
 * other one. What a panel opens on comes with the panel.
 */
export const Step = <M>(h: Html.H<M>, key: string, comes?: "on" | "back") =>
  h.div.key(key).class("ethect-step").attr("data-comes", comes);

/**
 * View: the one thing to do. What a press says is its key, and that of the two below: when the wallet
 * answers, a button does not turn into another one under the finger, or the focus, that is on it.
 */
export const Action = <M extends Tagged, C extends View.Input<M, any>>(
  h: Html.H<M>,
  message: M,
  children: C,
) =>
  h.button
    .key(message._tag)
    .class("ethect-action")
    .attr("type", "button")
    .on("click", () => message)
    .children(h.span(children));

/** View: another thing to do, quieter. */
export const Quiet = <M extends Tagged, C extends View.Input<M, any>>(
  h: Html.H<M>,
  message: M,
  children: C,
  icon?: IconName,
) =>
  h.button
    .key(message._tag)
    .class("ethect-link")
    .attr("type", "button")
    .on("click", () => message)
    .children(h.span(children), icon !== undefined && Icon(h, icon));

/**
 * View: a link to the page of somebody else, or to an app. A page opens beside this one. The scheme
 * of an app opens no page: a tab for it would stay empty.
 */
export const Link = <M>(h: Html.H<M>, href: string) =>
  h.a.attrs({
    href,
    ...(schemeOf(href) === "https:" && { target: "_blank", rel: "noopener noreferrer" }),
  });

/** View: the link that opens a wallet, as the one thing to do. */
export const LinkAction = <M extends Tagged, C extends View.Input<M, any>>(
  h: Html.H<M>,
  { href, message }: { readonly href: string; readonly message: M },
  children: C,
) =>
  Link(h, href)
    .key(message._tag)
    .class("ethect-action")
    .on("click", () => message)
    .children(h.span(children), Icon(h, "external"));

/**
 * View: what is said of the wallet that is asked. It stays from one answer to the next, so a screen
 * reader tells what changed: the wallet did not answer yet, it said no.
 */
export const Said = <M, C extends View.Input<M, any>>(h: Html.H<M>, children: C) =>
  h.div
    .key("said")
    .class("ethect-said")
    .attrs({ role: "status", "aria-atomic": "false" })
    .children(children);

/** View: what a button that copies does, and that it did, for a moment. */
export const CopyText = <M>(
  h: Html.H<M>,
  language: Language,
  about: "account" | "qr",
  isCopied: boolean,
) => [
  Icon(h, isCopied ? "check" : "copy"),
  h.span(language[`${about}.${isCopied ? "copied" : "copy"}`]),
];

/** View: the same, told to a screen reader. */
export const Copied = <M>(
  h: Html.H<M>,
  language: Language,
  about: "account" | "qr",
  isCopied: boolean,
) =>
  h.span
    .class("ethect-sr")
    .attr("role", "status")
    .children(isCopied && language[`${about}.copied`]);
