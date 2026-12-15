/**
 * The server entry. `effect/ui/html/HtmlServerVite` imports it in `vite dev`, to render each
 * request, and in `vite build`, to prerender every path of `prerender` to a static HTML file.
 */
import { layerHttp } from "effect/ui/html/HtmlServerHttp";
import { document } from "virtual:effect/ui/document";

import { App, isFound } from "./App.ts";
import { pages } from "./content.ts";
import { AppRoute } from "./routes.ts";

export default layerHttp(App, {
  routes: AppRoute,
  document,
  // A page has no data to wait for: only its chunk, which is on disk.
  budget: "5 seconds",
  status: (route) => (isFound(route) ? 200 : 404),
});

/** The landing page, every documentation page, and the 404 page (`404.html`). */
export const prerender = ["/", ...[...pages.keys()].map((slug) => `/${slug}`), "/404"];
