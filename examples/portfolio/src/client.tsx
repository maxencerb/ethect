import { Effect, Fiber, ManagedRuntime, Schedule, Schema } from "effect";
import { StrictMode, useEffect, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { Call } from "@ethect/core";
import { App } from "./App.tsx";
import { ethect } from "./ethect.ts";
import { Page, read } from "./page.ts";
import "./style.css";

const page = Schema.decodeUnknownSync(Page)(document.getElementById("data")!.textContent);
const runtime = ManagedRuntime.make(ethect(page.settings));
await runtime.runPromise(Call.hydrate(page.cache as Call.Dehydrated));

/** The page the server rendered, read again every fifteen seconds. */
function Live() {
  const [shown, setShown] = useState(page.shown);
  useEffect(() => {
    if (page.typed.length === 0) return;
    const fiber = runtime.runFork(
      read(page.settings, page.typed).pipe(
        Effect.map(setShown),
        Effect.schedule(Schedule.spaced("15 seconds")),
      ),
    );
    return () => void runtime.runFork(Fiber.interrupt(fiber));
  }, []);
  return <App typed={page.typed} shown={shown} />;
}

hydrateRoot(
  document.getElementById("root")!,
  <StrictMode>
    <Live />
  </StrictMode>,
);
