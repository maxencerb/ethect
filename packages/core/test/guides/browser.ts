/**
 * A browser for the files of a page: a window of happy-dom, the extensions installed in it, and what
 * React renders. The files are those the page shows, so loading them again is a visit.
 */
import { Effect, type Scope } from "effect";
import { Window } from "happy-dom";
import { type ComponentType, createElement, type ReactNode, StrictMode } from "react";
import type { TestWallet } from "../../src/testing.ts";
import { ANNOUNCE, REQUEST } from "../wallets/page.ts";
import { eventually } from "./ethect.ts";

/** The globals of a page. A test file runs one page at a time. */
const NAMES = ["window", "document", "location", "localStorage", "Event", "CustomEvent"] as const;

export interface Browser {
  readonly document: Document;
  /** The text of the page. */
  readonly text: () => string;
  /** Clicks the button that has this text, once it is there. Two `times` is a double click. */
  readonly click: (label: string, times?: number) => Effect.Effect<void>;
  /** Waits until the page has this text. */
  readonly shows: (text: string) => Effect.Effect<void>;
  /** The page is left as it is: what it runs goes on in the test, and the locks it held are free. */
  readonly leave: Effect.Effect<void>;
  /** Renders, or takes over the HTML that is there. Gives what React reported. */
  readonly render: (
    node: ReactNode,
    how?: "render" | "hydrate",
  ) => Effect.Effect<Array<unknown>, never, Scope.Scope>;
  /** Renders components of the page beside each other, as an app does. */
  readonly open: (
    ...components: ReadonlyArray<ComponentType>
  ) => Effect.Effect<void, never, Scope.Scope>;
}

export const browser = (options: {
  readonly url?: string;
  readonly cookie?: string;
  readonly html?: string;
  /** What it kept on an earlier visit. */
  readonly localStorage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  readonly wallets?: ReadonlyArray<TestWallet.TestWallet>;
}): Effect.Effect<Browser, never, Scope.Scope> =>
  Effect.gen(function* () {
    const window = new Window({ url: options.url ?? "https://app.example.com/" });
    const document = window.document as unknown as Document;
    if (options.cookie) document.cookie = options.cookie;
    document.body.innerHTML = `<div id="root">${options.html ?? ""}</div>`;
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const before = NAMES.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
        const { location, Event, CustomEvent } = window;
        const { localStorage = window.localStorage } = options;
        const globals = { window, document, location, localStorage, Event, CustomEvent };
        for (const [name, value] of Object.entries(globals)) {
          // Node has a `localStorage` of its own, that nothing can be assigned to
          Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
        }
        return before;
      }),
      (before) =>
        Effect.sync(() =>
          NAMES.forEach((name, i) => {
            if (before[i]) Object.defineProperty(globalThis, name, before[i]);
            else Reflect.deleteProperty(globalThis, name);
          }),
        ),
    );
    // Each visit has names of its own: a browser frees the locks of a page that is gone.
    let visit = 0;
    const { locks } = navigator;
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const request = (name: string, options: LockOptions, held: LockGrantedCallback<unknown>) =>
          locks.request(`${visit} ${name}`, options, held);
        Object.defineProperty(navigator, "locks", { value: { request }, configurable: true });
      }),
      () => Effect.sync(() => Reflect.deleteProperty(navigator, "locks")),
    );
    for (const { wallet, provider } of options.wallets ?? []) {
      const { id: rdns, name, icon = "data:image/svg+xml," } = wallet;
      const detail = { info: { uuid: rdns, rdns, name, icon }, provider };
      const announce = () =>
        void window.dispatchEvent(new window.CustomEvent(ANNOUNCE, { detail }));
      window.addEventListener(REQUEST, announce);
    }
    const root = document.getElementById("root")!;
    const text = () => root.textContent ?? "";
    const page: Browser = {
      document,
      text,
      open: (...components) =>
        Effect.asVoid(
          page.render(
            createElement(StrictMode, null, ...components.map((one) => createElement(one))),
          ),
        ),
      leave: Effect.sync(() => void visit++),
      shows: (expected) =>
        eventually(() => text().includes(expected)).pipe(
          Effect.timeoutOrElse({
            duration: "8 seconds",
            orElse: () => Effect.die(new Error(`It says "${text()}", and not "${expected}"`)),
          }),
        ),
      click: (label, times = 1) =>
        Effect.gen(function* () {
          const button = () =>
            [...document.querySelectorAll("button")].find((one) => one.textContent.includes(label));
          yield* eventually(() => button() !== undefined).pipe(
            Effect.timeoutOrElse({
              duration: "8 seconds",
              orElse: () => Effect.die(new Error(`No button "${label}" in "${text()}"`)),
            }),
          );
          const found = button()!;
          for (let time = 0; time < times; time++) found.click();
        }),
      render: (node, how = "render") =>
        Effect.gen(function* () {
          // It reads what the page is as it loads: `window` is there first.
          const { createRoot, hydrateRoot } = yield* Effect.promise(
            () => import("react-dom/client"),
          );
          const reported: Array<unknown> = [];
          const onRecoverableError = (error: unknown) => void reported.push(error);
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              if (how === "hydrate") return hydrateRoot(root, node, { onRecoverableError });
              const created = createRoot(root, { onRecoverableError });
              created.render(node);
              return created;
            }),
            (mounted) =>
              Effect.promise(async () => {
                mounted.unmount();
                // React ends its work in the turns that follow
                for (let turn = 0; turn < 3; turn++) await new Promise((r) => setImmediate(r));
              }),
          );
          return reported;
        }),
    };
    return page;
  });
