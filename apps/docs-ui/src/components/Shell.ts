/**
 * The frame of every documentation page: the header, the navigation, and the page in `main`.
 *
 * The navigation is one component for the whole visit, keyed the same on every page, so the
 * groups the reader opened and the tree they picked stay as they were.
 */
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { Header } from "./shell/Header.ts";
import { Navigator } from "./shell/Navigator.ts";

export interface ShellOptions<C> {
  /** The slug of the page shown, to mark it in the navigation. */
  readonly slug: string;
  readonly children: C;
}

export const Shell = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  { slug, children }: ShellOptions<C>,
) =>
  h.div
    .class("shell")
    .children(
      h.a.class("skip-link").attr("href", "#_top").children("Skip to content"),
      Header(h, slug),
      Navigator(h, { key: "navigator", props: { slug } }),
      h.main.class("site-main").children(children),
    );
