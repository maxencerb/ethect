// @vitest-environment happy-dom
/** The page of a server, as a browser takes it over: what is drawn stays, and lives. */
import { afterEach, assert, beforeEach, describe, it, vi } from "@effect/vitest";
import { Effect, Layer, Logger } from "effect";
import type { Component } from "effect/ui";
import { HtmlHydrate, HtmlServer } from "effect/ui/html";
import { Connection } from "@ethect/core";
import { WalletAccount } from "../src/WalletAccount.ts";
import { WalletButton } from "../src/WalletButton.ts";
import { WalletList } from "../src/WalletList.ts";
import { WalletNetworks } from "../src/WalletNetworks.ts";
import { WalletRequest } from "../src/WalletRequest.ts";
import { en } from "../src/locales.ts";
import * as WalletUi from "../src/WalletUi.ts";
import { alice, app, wallet } from "./app.ts";

/** All that is said, by the logger of Effect or on the console. */
const said: Array<unknown> = [];
const logger = Logger.layer([Logger.make(({ message }) => void said.push(message))]);
beforeEach(() => {
  said.length = 0;
  for (const level of ["error", "warn", "log"] as const) {
    vi.spyOn(console, level).mockImplementation((...line) => void said.push(line));
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** The account that the cookie of the last visit has. */
const known: Connection.Reconnecting = {
  _tag: "Reconnecting",
  wallet: "one",
  accounts: [alice],
  chainId: 1,
};
const withAccount = { initial: known, networkButton: "icon" } as const;

/** Every element and text of a page, in its order. */
const nodesOf = (page: Element) => {
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  const found: Array<Node> = [];
  while (walker.nextNode() !== null) found.push(walker.currentNode);
  return found;
};

/** The very same nodes: two that only look the same are a page that was drawn twice. */
const areSame = (some: ReadonlyArray<Node>, others: ReadonlyArray<Node>) =>
  some.length === others.length && some.every((node, at) => node === others[at]);

const all = { WalletButton, WalletList, WalletAccount, WalletNetworks, WalletRequest };
type Drawn = typeof WalletButton;

/** What a server sends for a component, once it has gone through the text of a page. */
const served = (component: Drawn, props: Component.Props<Drawn>, initial?: Connection.State) =>
  HtmlServer.renderToHtml(component, props).pipe(
    Effect.map(({ html, state }) => ({
      html,
      state: JSON.parse(HtmlServer.serializeState(state)),
    })),
    Effect.provide(
      WalletUi.layer().pipe(
        Layer.provideMerge(app({ wallets: [], ...(initial !== undefined && { initial }) })),
      ),
    ),
  );

/** Puts that in a page, and has a browser take it over. */
const hydrated = Effect.fnUntraced(function* (
  component: Drawn,
  props: Component.Props<Drawn>,
  { html, state }: Effect.Success<ReturnType<typeof served>>,
) {
  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.append(container);
  const before = nodesOf(container);
  const root = yield* HtmlHydrate.hydrateEffect(component, props, container, state, {
    onEmit: (event) => void said.push(event),
  });
  yield* root.adopted;
  return { container, before, root };
});

describe("the page of a server", () => {
  for (const [name, component] of Object.entries(all)) {
    it.effect(`${name} is taken over as it is, and nothing is said of it`, () =>
      Effect.gen(function* () {
        // With the account of the last visit, where a part can be told of it.
        const props = component === WalletButton ? withAccount : {};
        const page = yield* served(component as Drawn, props, known);
        const { before, container } = yield* hydrated(component as Drawn, props, page);
        assert.isNotEmpty(before);
        assert.isTrue(areSame(nodesOf(container), before), container.innerHTML);
        assert.deepStrictEqual(said, []);
      }).pipe(
        Effect.provide(
          WalletUi.layer().pipe(
            Layer.provideMerge(app({ wallets: [wallet("one").wallet], initial: known })),
          ),
        ),
        Effect.provide(logger),
      ),
    );
  }

  it.effect("a picture that failed before the page was awake has another in its place", () =>
    Effect.gen(function* () {
      const page = yield* served(WalletButton, withAccount, known);
      const width = vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get");
      for (const [size, isKept] of [
        [24, true],
        [0, false],
      ] as const) {
        width.mockReturnValue(size);
        const { container } = yield* hydrated(WalletButton, withAccount, page);
        const src = container.querySelector(".ethect-chain")!.getAttribute("src")!;
        assert.strictEqual(page.html.includes(src), isKept);
      }
    }).pipe(
      Effect.provide(
        WalletUi.layer().pipe(
          Layer.provideMerge(app({ wallets: [wallet("one").wallet], initial: known })),
        ),
      ),
      Effect.provide(logger),
    ),
  );

  it.effect("says nothing of the wallets of a browser, which a server cannot know", () =>
    Effect.gen(function* () {
      const { html } = yield* served(WalletList as unknown as Drawn, {});
      assert.include(html, en["selector.title"]);
      assert.notInclude(html, en["selector.empty"]);
    }),
  );
});
