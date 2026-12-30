import { Effect, ManagedRuntime, Schema } from "effect";
import { renderToString } from "react-dom/server";
import { App } from "./App.tsx";
import { ethect } from "./ethect.ts";
import { PageJson, read } from "./page.ts";
import type { Settings } from "./settings.ts";

/** Twenty accounts at most: anyone can ask for a page. */
const typedOf = (url: URL) => {
  const typed = (url.searchParams.get("of") ?? "").split(/[\s,]+/).filter(Boolean);
  return [...new Set(typed)].slice(0, 20);
};

/**
 * The server of the page. Its nodes serve every request, so a symbol is asked once: nothing here
 * is about one visitor.
 */
export const makeServer = (settings: Settings) => {
  const runtime = ManagedRuntime.make(ethect(settings));

  /** Answers a path, its query with it: the page, or what it shows as JSON. */
  const answer = (path: string, template: string) =>
    Effect.gen(function* () {
      const url = URL.parse(path, "http://localhost");
      if (url?.pathname !== "/" && url?.pathname !== "/api/portfolio") {
        return new Response("There is nothing here.", { status: 404 });
      }
      const page = yield* read(settings, typedOf(url));
      const json = yield* Schema.encodeEffect(PageJson)(page);
      if (url.pathname === "/api/portfolio") {
        return new Response(json, { headers: { "content-type": "application/json" } });
      }
      const html = template
        .replace("<!--app-->", () => renderToString(<App page={page} isOld={false} />))
        // A symbol is whatever a contract says: `<` is written so that it closes no tag.
        .replace("<!--data-->", () => json.replaceAll("<", "\\u003c"));
      return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
    });

  return {
    respond: (path: string, template: string) => runtime.runPromise(answer(path, template)),
    close: () => runtime.dispose(),
  };
};
export type Server = ReturnType<typeof makeServer>;
