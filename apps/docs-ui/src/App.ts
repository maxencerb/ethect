/**
 * The root: the route in its Model, and the page for it inside the site's frame.
 *
 * Each documentation page is a lazy component: its Markdown module is a chunk of its own,
 * loaded on its first visit. The server waits for it and renders the page whole; in the
 * browser, the page keeps its server HTML until its chunk has loaded, then adopts it.
 */
import { Schema } from "effect";
import { Component, Head, Router, UiSchema } from "effect/ui";
import { Html, HtmlHead } from "effect/ui/html";

import { pages } from "./content.ts";
import { Shell } from "./components/Shell.ts";
import { docPage } from "./pages/DocPage.ts";
import { Home } from "./pages/Home.ts";
import { NotFound } from "./pages/NotFound.ts";
import { AppRoute, slugOf } from "./routes.ts";
import { SITE_TITLE } from "./site.ts";

const lazyPages = new Map(
  [...pages].map(([slug, load]) => [
    slug,
    Component.lazy("DocPage", () => load().then((module) => docPage(module, `/${slug}`))),
  ]),
);

/** Whether a route has a page: the 404 page is served for the others. */
export const isFound = (route: AppRoute): boolean =>
  route._tag === "Home" || lazyPages.has(slugOf(route));

const AppMessage = UiSchema.TaggedEnum({ ChangedRoute: { route: AppRoute } });

export const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({ route: AppRoute }),
  message: AppMessage,
}).make({
  init: ($) => ({ route: $.props.route }),
  update: { ChangedRoute: (_, { route }) => ({ route }) },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  head: () => [Head.titleTemplate((title) => `${title} | ${SITE_TITLE}`), HtmlHead.lang("en")],
  view: (h, { route }) =>
    AppRoute.match(route, {
      Home: () => Home(h, { key: "home" }),
      Page: (route) => {
        const slug = slugOf(route);
        const Page = lazyPages.get(slug);
        return Shell(h, {
          slug,
          children: [
            Page === undefined
              ? NotFound(h, { key: "404" })
              : Page(h, { key: slug, fallback: () => h.p.class("loading").children("Loading…") }),
          ],
        });
      },
    }),
});
