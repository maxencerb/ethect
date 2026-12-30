import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Look, Placed } from "../props.ts";
import type { Texts } from "../text/language.ts";
import { Icon } from "./icons.ts";
import { part } from "./part.ts";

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
  language: Texts,
  about: "account" | "qr",
  isCopied: boolean,
) => [
  Icon(h, isCopied ? "check" : "copy"),
  h.span(language[`${about}.${isCopied ? "copied" : "copy"}`]),
];

/** View: the same, told to a screen reader. */
export const Copied = <M>(
  h: Html.H<M>,
  language: Texts,
  about: "account" | "qr",
  isCopied: boolean,
) =>
  h.span
    .class("ethect-sr")
    .attr("role", "status")
    .children(isCopied && language[`${about}.copied`]);
