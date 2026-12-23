/**
 * The site's URLs. The landing page is `/`; every other path is a documentation page, looked up
 * by its path in `content.ts`, or the 404 page when there is none.
 *
 * Its own file, as pages print links with it and `App.ts` imports the pages.
 */
import { Route } from "effect/ui";

export const AppRoute = Route.union({
  Home: Route.make("/"),
  Page: Route.make("/*"),
});
export type AppRoute = typeof AppRoute.Type;

/** A page's slug, `guides/ssr` for `/guides/ssr`, as `content.ts` keys the pages. */
export const slugOf = (route: Extract<AppRoute, { _tag: "Page" }>): string => route.params["*"];

/** The link to a page, from its slug. */
export const pageHref = (slug: string): string => AppRoute.Page.href({ params: { "*": slug } });
