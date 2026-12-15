/**
 * The browser entry: adopts the page the server rendered, then routes in the browser.
 */
import { Effect, Layer } from "effect";
import { Router } from "effect/ui";
import type { Renderer } from "effect/ui";
import { BrowserRouter, HtmlHydrate } from "effect/ui/html";

import { App } from "./App.ts";
import { AppRoute } from "./routes.ts";
import "./styles/index.css";

/** What the server rendered from: the Models of the page, written by `HtmlServer.serializeState`. */
const state: Renderer.State = JSON.parse(document.getElementById("state")?.textContent ?? "{}");

// A chunk the browser failed to load stays failed until the page reloads.
window.addEventListener("vite:preloadError", () => location.reload());

HtmlHydrate.hydrate(App, Router.props(AppRoute), document.getElementById("app")!, state).pipe(
  Layer.provide(BrowserRouter.layer({ routes: AppRoute })),
  Layer.launch,
  Effect.runFork,
);
