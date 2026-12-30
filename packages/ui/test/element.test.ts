// @vitest-environment happy-dom
/** `<ethect-wallet>`, on a page that knows nothing of effect/ui. */
import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer, Logger, Scope } from "effect";
import { TestClock } from "effect/testing";
import { ar, en, fr } from "../src/locales.ts";
import * as WalletUi from "../src/WalletUi.ts";
import { alice, app, nodes, sees, turn, wallet } from "./app.ts";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.documentElement.removeAttribute("lang");
});

/** Puts HTML on the page, and gives the first tag of it. */
const write = (html: string, around: Element = document.body) =>
  Effect.gen(function* () {
    around.insertAdjacentHTML("beforeend", html);
    yield* turn;
    return document.querySelector("ethect-wallet") as HTMLElement;
  });

/** What is written on a tag, but for what goes away. */
const text = (tag: Element) => {
  const copy = document.createElement("div");
  for (const child of tag.shadowRoot!.children) copy.append(child.cloneNode(true));
  for (const gone of copy.querySelectorAll("[inert]")) gone.remove();
  return copy.textContent;
};
const press = (tag: Element, name: string) =>
  Effect.andThen(
    Effect.sync(() => {
      const found = [...tag.shadowRoot!.querySelectorAll("button")].find(
        (button) =>
          button.closest("[inert]") === null &&
          (button.getAttribute("aria-label") === name || button.textContent.includes(name)),
      );
      if (found === undefined) throw new Error(`no "${name}" in ${text(tag)}`);
      found.click();
    }),
    turn,
  );
const change = (element: Element, name: string, value: string | null) =>
  Effect.andThen(
    Effect.sync(() =>
      value === null ? element.removeAttribute(name) : element.setAttribute(name, value),
    ),
    turn,
  );

const one = () => wallet("one");
/** The tag, over an app with a wallet that has `alice`. */
const tags = (options: WalletUi.ElementOptions = {}, person = one(), given = nodes().layer) =>
  WalletUi.element(options).pipe(
    Layer.provideMerge(app({ wallets: [person.wallet], nodes: given })),
  );

describe("a tag", () => {
  it.effect("is drawn once the layer is there, and one that comes later as it comes", () =>
    Effect.gen(function* () {
      const early = yield* write("<ethect-wallet></ethect-wallet>");
      // another file of this worker may have defined the tag: it is there then, and empty
      assert.strictEqual(early.shadowRoot?.textContent ?? "", "");
      yield* Effect.gen(function* () {
        yield* turn;
        assert.strictEqual(text(early), "Connect wallet");
        yield* write("<ethect-wallet></ethect-wallet>");
        const [, late] = document.querySelectorAll("ethect-wallet");
        assert.strictEqual(text(late!), "Connect wallet");
      }).pipe(Effect.provide(tags()));
      yield* turn;
      assert.strictEqual(text(early), "", "nothing is behind it any more");
    }),
  );

  it.effect("tells the page what its button reports, on itself and around it", () => {
    const person = one();
    return Effect.gen(function* () {
      const tag = yield* write("<main><ethect-wallet></ethect-wallet></main>");
      const heard: Array<unknown> = [];
      const hear = (event: Event) => {
        heard.push([event.type, event.target === tag, (event as CustomEvent).detail]);
      };
      for (const name of ["connected", "switchednetwork", "disconnected"]) {
        yield* Effect.acquireRelease(
          Effect.sync(() => document.addEventListener(name, hear)),
          () => Effect.sync(() => document.removeEventListener(name, hear)),
        );
      }
      yield* press(tag, "Connect wallet");
      yield* press(tag, "one");
      yield* person.yes;
      yield* person.goes(8453);
      yield* person.locks;
      assert.deepStrictEqual(heard, [
        ["connected", true, { _tag: "Connected", wallet: "one", accounts: [alice], chainId: 1 }],
        ["switchednetwork", true, { _tag: "SwitchedNetwork", chainId: 8453 }],
        ["disconnected", true, { _tag: "Disconnected" }],
      ]);
    }).pipe(Effect.provide(tags({}, person)));
  });

  it.effect("is heard on the page out of the shadow root that it is in", () => {
    const person = one();
    return Effect.gen(function* () {
      yield* write("<article></article>");
      const root = document.querySelector("article")!.attachShadow({ mode: "open" });
      const tag = document.createElement("ethect-wallet");
      root.append(tag);
      yield* turn;
      const heard: Array<string> = [];
      const hear = ({ type }: Event) => void heard.push(type);
      yield* Effect.acquireRelease(
        Effect.sync(() => document.addEventListener("connected", hear)),
        () => Effect.sync(() => document.removeEventListener("connected", hear)),
      );
      yield* press(tag, "Connect wallet");
      yield* press(tag, "one");
      yield* person.yes;
      assert.deepStrictEqual(heard, ["connected"]);
    }).pipe(Effect.provide(tags({}, person)));
  });

  it.effect("that is moved is as it was, and one that is taken away is over", () =>
    Effect.gen(function* () {
      const tag = yield* write("<header><ethect-wallet></ethect-wallet></header><footer></footer>");
      yield* press(tag, "Connect wallet");
      assert.include(text(tag), "oneInstalled");
      document.querySelector("footer")!.append(tag);
      yield* turn;
      assert.include(text(tag), "oneInstalled");
      yield* TestClock.adjust("1 second");
      tag.remove();
      yield* turn;
      assert.strictEqual(text(tag), "");
      document.body.append(tag);
      yield* turn;
      assert.strictEqual(text(tag), "Connect wallet");
    }).pipe(Effect.provide(tags())),
  );

  // a page of Safari 17.0 crashes when two of them share one
  it.effect("has a style sheet of its own", () =>
    Effect.gen(function* () {
      yield* write("<ethect-wallet></ethect-wallet><ethect-wallet></ethect-wallet>");
      const [first, second] = [...document.querySelectorAll("ethect-wallet")].map(
        (tag) => tag.shadowRoot!.adoptedStyleSheets,
      );
      assert.lengthOf(first!, 1);
      assert.lengthOf(second!, 1);
      assert.notStrictEqual(first![0], second![0]);
    }).pipe(Effect.provide(tags())),
  );
});

describe("the balance on the tags of a page", () => {
  const shown = () =>
    [...document.querySelectorAll("ethect-wallet")].map((tag) => text(tag).match(/\d+ ETH/)?.[0]);
  const connected = Effect.fnUntraced(function* (person: ReturnType<typeof one>) {
    yield* write('<ethect-wallet show="balance"></ethect-wallet>'.repeat(2));
    yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
    yield* turn;
    yield* person.yes;
  });

  it.effect("is read once for all of them, and again once a program says so", () => {
    const person = one();
    let has = 7n;
    const { asked, layer } = nodes(Effect.sync(() => has * 10n ** 18n));
    return Effect.gen(function* () {
      yield* connected(person);
      assert.deepStrictEqual(shown(), ["7 ETH", "7 ETH"]);
      assert.deepStrictEqual(asked, [1]);
      has = 5n;
      yield* TestClock.adjust("15 seconds");
      yield* turn;
      assert.deepStrictEqual(shown(), ["5 ETH", "5 ETH"]);
      assert.deepStrictEqual(asked, [1, 1]);
      has = 4n;
      yield* WalletUi.GetBalance.invalidate();
      yield* turn;
      assert.deepStrictEqual(shown(), ["4 ETH", "4 ETH"]);
      assert.deepStrictEqual(asked, [1, 1, 1]);
    }).pipe(Effect.provide(tags({ networkButton: false }, person, layer)));
  });

  it.effect("is not read while nobody sees the page, and is read as they come back", () => {
    const person = one();
    const { asked, layer } = nodes();
    return Effect.gen(function* () {
      yield* sees("hidden");
      yield* connected(person);
      assert.deepStrictEqual(asked, []);
      yield* sees("visible");
      assert.deepStrictEqual(asked, [1]);
      yield* sees("hidden");
      yield* TestClock.adjust("10 minutes");
      yield* turn;
      assert.deepStrictEqual(asked, [1]);
      yield* sees("visible");
      assert.deepStrictEqual(asked, [1, 1]);
    }).pipe(Effect.provide(tags({}, person, layer)));
  });
});

describe("the attributes of a tag", () => {
  const button = (tag: Element) => tag.shadowRoot!.querySelector(".ethect-button")!;
  const connected = Effect.fnUntraced(function* (html: string, person: ReturnType<typeof one>) {
    const tag = yield* write(html);
    yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
    yield* turn;
    yield* person.yes;
    return tag;
  });

  it.effect("win over what the app gives, and are read again when they change", () => {
    const person = one();
    return Effect.gen(function* () {
      const tag = yield* connected(
        '<ethect-wallet size="small" show="name"></ethect-wallet>',
        person,
      );
      assert.strictEqual(button(tag).getAttribute("data-size"), "small");
      assert.notInclude(text(tag), "Ethereum");
      yield* change(tag, "network-button", "icon");
      assert.include(text(tag), "Ethereum. Switch network");
      assert.isNotNull(button(tag).querySelector('[data-state="chain"][data-alone]'));
      yield* change(tag, "network-button", "name");
      assert.include(text(tag), "EthereumSwitch network");
      assert.isNull(button(tag).querySelector('[data-state="chain"][data-alone]'));
      yield* change(tag, "size", null);
      assert.isNull(button(tag).getAttribute("data-size"));
      yield* change(tag, "show", "  network \n name ");
      assert.match(text(tag), /EthereumSwitch networkEthereum0xf39F…2266/);
      yield* change(tag, "network-button", "false");
      assert.notInclude(text(tag), "Switch network");
      yield* change(tag, "show", "");
      assert.lengthOf(button(tag).querySelectorAll("button"), 0);
      yield* change(tag, "show", null);
      assert.isNotNull(tag.shadowRoot!.querySelector(".ethect-avatar"));
    }).pipe(Effect.provide(tags({ networkButton: false }, person)));
  });

  it.effect("take away the button of the network, where the app has one", () => {
    const person = one();
    return Effect.gen(function* () {
      const tag = yield* connected("<ethect-wallet></ethect-wallet>", person);
      assert.include(text(tag), "Switch network");
      yield* change(tag, "network-button", "false");
      assert.notInclude(text(tag), "Switch network");
    }).pipe(Effect.provide(tags({ networkButton: "name" }, person)));
  });

  it.effect("leave the rest to the app: the names of the accounts too", () => {
    const person = one();
    const profile = () => Effect.succeed({ name: "alice.eth" });
    return Effect.gen(function* () {
      const tag = yield* connected('<ethect-wallet show="name"></ethect-wallet>', person);
      assert.include(text(tag), "alice.eth");
    }).pipe(Effect.provide(tags({ profile }, person)));
  });

  it.effect("that do not read are as with none, and are told once in the log", () => {
    const person = one();
    const lines: Array<unknown> = [];
    const logger = Logger.make(({ message }) => void lines.push(message));
    return Effect.gen(function* () {
      const tag = yield* connected(
        '<ethect-wallet show="name picture" size="tiny" network-button="no" locale="xx" requests="no"></ethect-wallet>',
        person,
      );
      assert.strictEqual(button(tag).getAttribute("data-size"), "small", "as the app says");
      assert.isNotNull(tag.shadowRoot!.querySelector(".ethect-avatar"));
      assert.include(text(tag), "Ethereum");
      yield* change(tag, "requests", "false");
      yield* write('<ethect-wallet size="tiny"></ethect-wallet>');
      assert.deepStrictEqual(
        new Set(lines.map((line) => String(line).split(">")[0])),
        new Set([
          '<ethect-wallet locale="xx"',
          '<ethect-wallet network-button="no"',
          '<ethect-wallet requests="no"',
          '<ethect-wallet show="name picture"',
          '<ethect-wallet size="tiny"',
        ]),
      );
      assert.lengthOf(lines, 5);
    }).pipe(
      Effect.provide(
        tags({ size: "small" }, person).pipe(Layer.provideMerge(Logger.layer([logger]))),
      ),
    );
  });

  it.effect("draw what waits in the wallet, but for `requests`", () => {
    const person = one();
    return Effect.gen(function* () {
      const tag = yield* connected("<ethect-wallet></ethect-wallet>", person);
      const live = () => tag.shadowRoot!.querySelector(".ethect-request");
      assert.isNotNull(live());
      yield* change(tag, "requests", "false");
      assert.isNull(live());
      yield* change(tag, "requests", "");
      assert.isNotNull(live());
    }).pipe(Effect.provide(tags({}, person)));
  });
});

describe("the language of a tag", () => {
  const said = (tag: Element) =>
    tag.shadowRoot!.querySelector(".ethect-part")!.getAttribute("lang");
  const locales = [ar, fr];

  it.effect("is the one it names, else the one of the page around it, else English", () =>
    Effect.gen(function* () {
      document.documentElement.lang = "ar";
      const tag = yield* write(
        '<section lang="fr-CA"><ethect-wallet locale="ar-EG"></ethect-wallet></section>',
      );
      assert.strictEqual(said(tag), "ar");
      yield* change(tag, "locale", null);
      assert.strictEqual(said(tag), "fr");
      assert.strictEqual(text(tag), fr["button.connect"]);
      // the page changes its language
      yield* change(document.querySelector("section")!, "lang", null);
      assert.strictEqual(said(tag), "ar");
      yield* change(document.documentElement, "lang", "es");
      assert.strictEqual(said(tag), "en");
      yield* change(document.documentElement, "lang", "FR");
      assert.strictEqual(said(tag), "fr");
      yield* change(tag, "locale", "en");
      assert.strictEqual(said(tag), "en");
    }).pipe(Effect.provide(tags({ locales }))),
  );

  it.effect("is found out of the shadow root that the tag is in", () =>
    Effect.gen(function* () {
      yield* write('<article lang="fr"></article>');
      const root = document.querySelector("article")!.attachShadow({ mode: "open" });
      const tag = document.createElement("ethect-wallet");
      root.append(tag);
      yield* turn;
      assert.strictEqual(said(tag), "fr");
    }).pipe(Effect.provide(tags({ locales }))),
  );

  it.effect("is the one that the app gives where it would be English", () => {
    const mine = { ...en, "button.connect": "Sign in" };
    return Effect.gen(function* () {
      const tag = yield* write("<ethect-wallet></ethect-wallet>");
      for (const lang of ["", "en-GB", "es"]) {
        yield* change(document.documentElement, "lang", lang);
        assert.strictEqual(text(tag), "Sign in", lang);
      }
      yield* change(document.documentElement, "lang", "fr");
      assert.strictEqual(said(tag), "fr");
    }).pipe(Effect.provide(tags({ locales, language: mine })));
  });
});

describe("two layers", () => {
  it.effect("draw the tags one at a time: the last one built, then the one before", () =>
    Effect.gen(function* () {
      const tag = yield* write("<ethect-wallet></ethect-wallet>");
      const build = (words: string) =>
        Effect.gen(function* () {
          const scope = yield* Scope.make();
          const language = { ...en, "button.connect": words };
          yield* Layer.buildWithScope(Layer.fresh(tags({ language })), scope);
          yield* turn;
          return Effect.andThen(Scope.close(scope, Exit.void), turn);
        });
      const first = yield* build("first");
      const second = yield* build("second");
      assert.strictEqual(text(tag), "second");
      const third = yield* build("third");
      yield* second;
      assert.strictEqual(text(tag), "third", "the one that draws goes on");
      yield* third;
      assert.strictEqual(text(tag), "first");
      yield* first;
      assert.strictEqual(text(tag), "");
    }),
  );

  it.effect("may come of two copies of the module: the tag is defined once", () =>
    Effect.gen(function* () {
      yield* Effect.scoped(Layer.build(tags()));
      const again = "../src/internal/tag.ts?again";
      const copy: typeof import("../src/internal/tag.ts") = yield* Effect.promise(
        () => import(/* @vite-ignore */ again),
      );
      const tag = yield* write("<ethect-wallet></ethect-wallet>");
      yield* copy.drawAll((_, root) =>
        Effect.sync(() => {
          root.append("drawn by the copy");
          return () => {};
        }),
      );
      assert.strictEqual(tag.shadowRoot!.textContent, "drawn by the copy");
    }),
  );
});

describe("a page with no button", () => {
  const added = () => document.body.lastElementChild!;
  /** What was added goes once its panel has left the screen. */
  const isGone = (count: number) =>
    Effect.promise(() =>
      vi.waitFor(() => assert.strictEqual(document.body.children.length, count)),
    );
  const waiting = Effect.gen(function* () {
    const fiber = yield* Effect.forkScoped(WalletUi.connect);
    yield* turn;
    return fiber;
  });

  it.effect(
    "has the list added for a program, in the language of the page, then taken away",
    () => {
      const person = one();
      return Effect.gen(function* () {
        document.documentElement.lang = "fr";
        yield* write("<main></main>");
        const program = yield* waiting;
        assert.include(text(added()), fr["selector.title"]);
        assert.isNull(added().shadowRoot!.querySelector(".ethect-trigger"));
        yield* press(added(), "one");
        yield* person.yes;
        assert.strictEqual((yield* Fiber.join(program)).wallet, "one");
        yield* turn;
        assert.strictEqual(document.body.children.length, 1);
      }).pipe(Effect.provide(tags({ locales: [fr] }, person)));
    },
  );

  it.effect("has it over the modal dialog that is open, and keeps it when that one goes", () =>
    Effect.gen(function* () {
      yield* write('<main></main><div role="dialog" aria-modal="true"></div>');
      const dialog = added();
      const program = yield* waiting;
      const list = dialog.lastElementChild!;
      assert.include(text(list), "oneInstalled");
      dialog.remove();
      yield* turn;
      assert.strictEqual(added(), list);
      assert.include(text(list), "oneInstalled");
      assert.isUndefined(program.pollUnsafe());
      yield* press(list, "Close");
      assert.strictEqual((yield* Effect.flip(Fiber.join(program)))._tag, "SignerRejected");
    }).pipe(Effect.provide(tags())),
  );

  it.effect("has it again the next time", () =>
    Effect.gen(function* () {
      for (let time = 0; time < 2; time++) {
        const program = yield* waiting;
        yield* press(added(), "Close");
        assert.strictEqual((yield* Effect.flip(Fiber.join(program)))._tag, "SignerRejected");
        yield* isGone(0);
      }
    }).pipe(Effect.provide(tags())),
  );
});
