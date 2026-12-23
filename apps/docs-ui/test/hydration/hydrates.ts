/**
 * Every page hydrates without rebuilding a node: what the browser builds from the page's state
 * is, node for node, what the server rendered, and the head it computes is the server's.
 *
 * `ssr` renders the page as the build does (static), hydrates it in a fresh document, and fails
 * on any node rebuilt instead of adopted, any Model that drifted, or any head entry that differs.
 *
 * The pages are split by section, a test file each: one worker holding the documents of all of
 * them runs out of memory.
 */
import { describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Router } from "effect/ui";
import { ssr } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";

import { App } from "../../src/App.ts";
import { landing, pages } from "../../src/content.ts";
import { AppRoute } from "../../src/routes.ts";

/** The paths of the pages whose slug starts with one of `sections`. */
export const pathsIn = (...sections: ReadonlyArray<string>) =>
  [...pages.keys()]
    .filter((slug) =>
      sections.some((section) => slug === section || slug.startsWith(`${section}/`)),
    )
    .map((slug) => `/${slug}`);

/**
 * The page's module is loaded first: the test clock does not wait for the test runner to
 * compile it, where a build waits for its chunk.
 */
const load = (url: string) =>
  Effect.promise(async () => (url === "/" ? landing() : pages.get(url.slice(1))?.()));

export const hydrates = (name: string, paths: ReadonlyArray<string>) =>
  describe(name, () => {
    it.effect.each(paths)("%s", (url) =>
      load(url).pipe(
        Effect.andThen(ssr(App, Router.props(AppRoute), { static: true, budget: "5 seconds" })),
        Effect.scoped,
        Effect.provide(Layer.mergeAll(TestHost.layer(), Router.memory({ routes: AppRoute, url }))),
      ),
    );
  });
