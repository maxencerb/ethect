import { Effect, Fiber, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import { StrictMode, useEffect, useState } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { Page, PageJson } from "./page.ts";
import "./style.css";

/** Asks the server, which reads the chains: the browser never knows where the nodes are. */
const read = HttpClient.get(`/api/portfolio${location.search}`).pipe(
  Effect.flatMap(HttpClientResponse.filterStatusOk),
  Effect.flatMap(HttpClientResponse.schemaBodyJson(Schema.toCodecJson(Page))),
  Effect.timeout("15 seconds"), // longer than the server gives its nodes
  Effect.provide(FetchHttpClient.layer),
);

/** The page, read again every fifteen seconds. */
function Live({ first }: { readonly first: Page }) {
  const [page, setPage] = useState(first);
  const [isOld, setIsOld] = useState(false);
  useEffect(() => {
    if (first.typed.length === 0) return;
    const again = read.pipe(
      Effect.delay("15 seconds"),
      Effect.match({
        onSuccess: (page) => {
          setPage(page);
          setIsOld(false);
        },
        onFailure: () => setIsOld(true),
      }),
      Effect.forever,
    );
    const fiber = Effect.runFork(again);
    return () => void Effect.runFork(Fiber.interrupt(fiber));
  }, [first]);
  return <App page={page} isOld={isOld} />;
}

const live = (first: Page) => (
  <StrictMode>
    <Live first={first} />
  </StrictMode>
);
const root = document.getElementById("root")!;
const sent = Schema.decodeUnknownOption(PageJson)(document.getElementById("data")!.textContent);

// The HTML of the server stays when what came with it cannot be read, until the page is read again.
if (Option.isSome(sent)) hydrateRoot(root, live(sent.value));
else createRoot(root).render(live(await Effect.runPromise(read)));
