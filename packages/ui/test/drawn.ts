/** A component on a page without a browser, as its person sees it and presses it. */
import { Effect } from "effect";
import type { Component } from "effect/ui";
import { BrowserHost } from "effect/ui/html";
import type { Panel } from "../src/internal/data.ts";
import type { WalletButton } from "../src/WalletButton.ts";
import { turn } from "./app.ts";

/**
 * Whether the person can press it. A panel that closes is still drawn, and is inert. What is behind a
 * modal one is hidden from a screen reader, and a layer is over it.
 */
const isThere = (element: Element) =>
  element.closest('[inert], [aria-hidden="true"]') === null &&
  !(element as HTMLButtonElement).disabled;

const named = (element: Element, name: string) =>
  element.getAttribute("aria-label") === name || element.textContent?.includes(name) === true;

/** The panel that is open: one that closes is still drawn, and is inert. */
const panelOf = (container: Element): Panel | null => {
  const open = container.querySelector('[role="dialog"]:not([inert])');
  if (open === null) return null;
  if (open.querySelector(".ethect-account") !== null) return "account";
  return open.querySelector(".ethect-networks, .ethect-network-step") === null
    ? "wallets"
    : "networks";
};

/**
 * Draws a component at the end of an element of the page, until the test is over: one of ours, or one of
 * an app that has some of ours in it.
 */
export const draw = Effect.fnUntraced(function* <C extends Component.Any>(
  component: C,
  props: Component.Props<C>,
  around: Element = document.body,
) {
  const container = document.createElement("div");
  yield* Effect.acquireRelease(
    Effect.sync(() => around.append(container)),
    () => Effect.sync(() => container.remove()),
  );
  const events: Array<Component.Events<C>> = [];
  yield* BrowserHost.mountEffect(
    component as unknown as typeof WalletButton,
    props as {},
    container,
    {
      onEmit: (event) => void events.push(event as Component.Events<C>),
      head: false,
    },
  );
  yield* turn;
  const buttons = (name: string) =>
    [...container.querySelectorAll("button, a")].filter(
      (element) => isThere(element) && named(element, name),
    );
  /** Presses it, and gives the page no time: all that is there after was done in the press. */
  const click = (name: string) =>
    Effect.sync(() => {
      const [found, ...others] = buttons(name);
      if (found === undefined || others.length > 0) {
        const count = found === undefined ? 0 : others.length + 1;
        throw new Error(`${count} of "${name}" in ${container.textContent}`);
      }
      (found as HTMLElement).click();
    });
  return {
    container,
    events,
    panel: () => panelOf(container),
    /** What is written on it, but for what goes away. */
    text: () => {
      const copy = container.cloneNode(true) as Element;
      for (const gone of copy.querySelectorAll("[inert]")) gone.remove();
      return copy.textContent ?? "";
    },
    has: (name: string) => buttons(name).length > 0,
    find: (css: string) => container.querySelector(css),
    click,
    press: (name: string) => Effect.andThen(click(name), turn),
  };
});
