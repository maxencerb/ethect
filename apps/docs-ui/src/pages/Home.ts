/**
 * The landing page.
 */
import { Schema } from "effect";
import { Html } from "effect/ui/html";

import { Seo } from "#components/Seo";
import { SITE_DESCRIPTION, SITE_TITLE } from "../site.ts";

export const Home = Html.component({
  name: "Home",
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => Seo({ title: SITE_TITLE, description: SITE_DESCRIPTION, path: "/" }),
  view: (h) => h.main.class("home").children(h.h1(SITE_TITLE), h.p(SITE_DESCRIPTION)),
});
