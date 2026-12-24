import { Effect, ManagedRuntime, Schema } from "effect";
import { renderToString } from "react-dom/server";
import { Call } from "@ethect/core";
import { App } from "./App.tsx";
import { ethect } from "./ethect.ts";
import { Page, read } from "./page.ts";
import { fakePrices } from "./prices.ts";
import type { Settings } from "./settings.ts";

/** Twenty accounts at most: anyone can ask for a page. */
const typedOf = (url: URL) => {
  const typed = (url.searchParams.get("of") ?? "").split(/[\s,]+/).filter(Boolean);
  return [...new Set(typed)].slice(0, 20);
};

/**
 * The server of the page. Its nodes serve every request, so a symbol is asked once: nothing here
 * is about one visitor. `origin` is where it is, for the prices that it asks itself: what the
 * visitor says of it, in the header `Host`, is not trusted.
 */
export const makeServer = (settings: Settings, origin: string) => {
  const runtime = ManagedRuntime.make(ethect(settings));

  /** The page, with what it shows already read. */
  const page = (url: URL, template: string) =>
    Effect.gen(function* () {
      const typed = typedOf(url);
      const here = { ...settings, prices: new URL(settings.prices, origin).href };
      const [cache, shown] = yield* read(here, typed).pipe(Call.recorded);
      const data = yield* Schema.encodeEffect(Page)({ typed, shown, settings, cache });
      return (
        template
          .replace("<!--app-->", () => renderToString(<App typed={typed} shown={shown} />))
          // A symbol is whatever a contract says: `<` is written so that it closes no tag.
          .replace("<!--data-->", () => data.replaceAll("<", "\\u003c"))
      );
    });

  return {
    /** Answers a path, its query with it. */
    respond: async (path: string, template: string) => {
      const url = new URL(path, origin);
      if (url.pathname === "/api/prices") {
        return Response.json(fakePrices((url.searchParams.get("symbols") ?? "").split(",")));
      }
      const html = await runtime.runPromise(page(url, template));
      return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
    },
    close: () => runtime.dispose(),
  };
};
export type Server = ReturnType<typeof makeServer>;
