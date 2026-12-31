// @vitest-environment happy-dom
/** The components with no look: what their parts do on the elements of somebody else. */
import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import { Effect, Fiber, Layer, Logger, Schema } from "effect";
import { Html } from "effect/ui/html";
import { type Connection, Signer, type Transport, type Wallets } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { MockProvider } from "@ethect/core/testing";
import * as Headless from "../src/Headless.ts";
import { addressOf } from "../src/internal/look/icons.ts";
import { landscape } from "../src/internal/look/landscape.ts";
import { noLogo } from "../src/internal/look/picture.ts";
import { fr } from "../src/locales.ts";
import { WalletAccount } from "../src/WalletAccount.ts";
import { WalletNetworks } from "../src/WalletNetworks.ts";
import * as WalletUi from "../src/WalletUi.ts";
import {
  after,
  alice,
  app,
  bob,
  listed,
  nodes,
  showing,
  told,
  turn,
  waiting,
  wallet,
} from "./app.ts";
import { draw } from "./drawn.ts";
import { asked, code, connected, known, reconnecting, refusedWindow, waits } from "./states.ts";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** What was said in the log. */
const logged = () => {
  const lines: Array<unknown> = [];
  const layer = Logger.layer([Logger.make(({ message }) => void lines.push(message))]);
  return { lines, layer };
};

interface Visit {
  readonly initial?: Connection.State;
  readonly nodes?: Layer.Layer<Transport.Chains>;
  readonly profile?: (address: string) => Effect.Effect<{ readonly picture: string }>;
}

/** The app of somebody who draws the components by themselves. */
const own = (wallets: ReadonlyArray<Wallets.Wallet>, { profile, ...visit }: Visit = {}) =>
  Effect.provide(
    Headless.layer({ ...(profile && { profile }) }).pipe(
      Layer.provideMerge(app({ wallets, ...visit })),
    ),
  );

const none = { props: {}, onEmit: () => undefined };

/** A page with this in it. */
const pageOf = <const C>(content: (h: Html.H<never>) => C) =>
  Html.component({ name: "Page", model: Schema.Null, message: Schema.Never }).make({
    init: () => null,
    update: () => null,
    view: (h) => h.main(content(h as never) as never),
  });
const show = (content: Parameters<typeof pageOf>[0]) => draw(pageOf(content), {});

const List = (h: Html.H<never>, props: Headless.WalletListProps = {}) =>
  Headless.WalletList(h, {
    props,
    onEmit: () => undefined,
    view: ({ screen, ...parts }) =>
      parts.root(h.section).children(
        parts.title(h.h2),
        parts.search(h.input),
        parts.text(h.p),
        ...screen.wallets.map((one) =>
          parts
            .wallet(h.button.key(one.id), one)
            .children(parts.icon(h.img, one), h.span(one.name), h.small(one.tag?.text)),
        ),
        screen.link &&
          Headless.WalletCode(h, {
            props: screen.link,
            view: ({ link }) => h.div(link(h.a.class("app"))?.children("The link")),
          }),
        parts.action(h.button.class("action")),
        parts.copy(h.button),
        ...screen.offers.map((one) => parts.store(h.a.key(one.id), one)),
        parts.all(h.button),
        parts.none(h.button),
        parts.back(h.button),
        parts.close(h.button.class("close")),
      ),
  });
const Account = (h: Html.H<never>, props: Headless.WalletAccountProps = {}) =>
  Headless.WalletAccount(h, {
    props,
    onEmit: () => undefined,
    view: (parts) =>
      parts
        .root(h.section)
        .children(
          parts.title(h.h2),
          parts.avatar(h.img),
          parts.name(h.p),
          h.p.class("balance").children(parts.balance?.text),
          parts.copy(h.button),
          parts.networks(h.button),
          parts.explorer(h.a),
          parts.wallets(h.button),
          parts.disconnect(h.button),
          parts.back(h.button),
        ),
  });
const Networks = (h: Html.H<never>, props: Headless.WalletNetworksProps = {}) =>
  Headless.WalletNetworks(h, {
    props,
    onEmit: () => undefined,
    view: ({ screen, ...parts }) =>
      parts
        .root(h.section)
        .children(
          parts.title(h.h2),
          parts.text(h.p),
          ...screen.networks.map((one) =>
            parts
              .network(h.button.key(`${one.id}`), one)
              .children(parts.icon(h.img, one), h.span(one.name)),
          ),
          parts.action(h.button),
          parts.back(h.button),
        ),
  });
const Button = (h: Html.H<never>, props: Headless.WalletButtonProps = {}) =>
  Headless.WalletButton(h, {
    props,
    onEmit: () => undefined,
    view: (parts) =>
      parts
        .root(h.div)
        .children(
          parts.button(h.button.class("main")),
          parts.status(h.span.class("said")),
          parts
            .portal(h.div)
            ?.children(
              parts.backdrop(h.div),
              parts
                .popup(h.div.class("popup"))
                .children(parts.panels(h, { wallets: List, account: Account, networks: Networks })),
            ),
        ),
  });
const Request = (h: Html.H<never>) =>
  Headless.WalletRequest(h, {
    ...none,
    view: ({ request, ...parts }) =>
      parts
        .status(parts.root(h.div.class("request")))
        .children(
          request !== undefined && [
            parts.title(h.p),
            parts.text(h.p),
            parts.action(h.button),
            parts.close(h.button),
          ],
        ),
  });

const signing = Effect.andThen(Effect.forkScoped(Signer.signMessage("Hello")), turn);

describe("a wallet of one's own", () => {
  it.effect("has a place for the focus after each panel, with no button for the networks", () =>
    Effect.gen(function* () {
      const page = yield* show((h) => Button(h));
      yield* Effect.forkScoped(WalletUi.open("networks"));
      yield* turn;
      assert.include(page.text(), "Base");
      assert.strictEqual(page.find("[data-final-focus]"), page.find(".main"));
    }).pipe(own([wallet("one").wallet], { initial: connected() })),
  );

  it.effect("connects, shows the account, changes the network and leaves", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const page = yield* show((h) => Button(h));
      yield* page.press("Connect wallet");
      assert.strictEqual(page.find(".popup")?.getAttribute("aria-label"), "Connect wallet");
      yield* page.press("one");
      yield* after("300 millis");
      assert.include(page.text(), "Confirm in one");
      yield* one.yes;
      assert.strictEqual(page.find(".main")?.textContent?.replace(/\W/g, ""), "0xf39F2266");
      assert.strictEqual(page.find(".said")?.textContent, "Connected with one");
      yield* page.press("0xf39F");
      assert.strictEqual(page.find(".balance")?.textContent, "<0.000001 ETH");
      yield* page.press("Ethereum");
      yield* page.press("Base");
      assert.include(page.text(), "Confirm the network change in one");
      yield* one.yes;
      assert.include(page.text(), "Copy address", "the account again, on the other network");
      assert.isTrue(page.has("Base"));
      yield* page.press("Disconnect");
      assert.isTrue(page.has("Connect wallet"));
      assert.strictEqual(page.find(".said")?.textContent, "Disconnected");
    }).pipe(own([one.wallet]));
  });

  it.effect("takes panels that are drawn, which close it and go back in it", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const page = yield* show((h) =>
        Headless.WalletButton(h, {
          ...none,
          view: (parts) =>
            parts.root(h.div).children(
              parts.button(h.button.class("main")),
              parts.portal(h.div)?.children(
                parts.popup(h.div).children(
                  parts.panels(h, {
                    wallets: List,
                    account: (h) => WalletAccount(h, { props: { canClose: true } }),
                    networks: (h) => WalletNetworks(h, {}),
                  }),
                ),
              ),
            ),
        }),
      );
      yield* page.press("Connect wallet");
      yield* page.press("one");
      yield* one.yes;
      yield* page.press("0xf39F");
      assert.include(page.text(), "Copy address");
      yield* page.press("Ethereum");
      assert.isTrue(page.has("Base"));
      yield* page.press("Back");
      assert.include(page.text(), "Copy address");
      yield* page.press("Close");
      assert.isNull(page.find("[role=dialog]:not([data-closed])"));
    }).pipe(own([one.wallet]));
  });

  it.effect("draws a panel until it is gone, and a new one as it opens again", () => {
    const many = Array.from({ length: 8 }, (_, at) => wallet(`w${at}`).wallet);
    return Effect.gen(function* () {
      const page = yield* show((h) => Button(h));
      yield* page.press("Connect wallet");
      yield* page.press("All wallets");
      const first = page.find(".popup section");
      yield* page.click("Close");
      assert.include(first?.textContent, "All wallets", "as it was");
      assert.isTrue(first?.isConnected);
      (page.find(".main") as HTMLElement).click();
      yield* turn;
      assert.notStrictEqual(page.find(".popup section"), first);
      assert.isFalse(page.has("Back"), "on its first screen");
    }).pipe(own(many));
  });

  it.effect("has a dialog that is called as the page calls it", () =>
    Effect.gen(function* () {
      const page = yield* show((h) =>
        Headless.WalletButton(h, {
          ...none,
          view: ({ button, popup, portal }) =>
            h.div(
              button(h.button),
              portal(h.div)?.children(popup(h.div.attr("aria-labelledby", "mine")).children("Hi")),
            ),
        }),
      );
      yield* page.press("Connect wallet");
      const dialog = page.find("[role=dialog]");
      assert.strictEqual(dialog?.getAttribute("aria-labelledby"), "mine");
      assert.isFalse(dialog?.hasAttribute("aria-label"));
    }).pipe(own([])),
  );

  it.effect("keeps its panel when a menu hides the button with the press", () =>
    Effect.gen(function* () {
      const page = yield* show((h) => Button(h));
      yield* page.press("Connect wallet");
      const main = page.find(".main") as HTMLElement;
      vi.spyOn(main.parentElement!, "checkVisibility").mockReturnValue(false);
      yield* after("3 seconds");
      assert.isTrue(page.has("Close"));
    }).pipe(own([wallet("one").wallet])),
  );

  it.effect("leaves a network that the app does not have, for the only one that it has", () =>
    Effect.gen(function* () {
      const page = yield* show((h) => Account(h));
      assert.strictEqual(page.find(".balance")?.textContent, "");
      assert.isTrue(page.has("Polygon"));
    }).pipe(
      own([wallet("one", { chainId: 137, isKnown: true }).wallet], {
        initial: connected("one", { chainId: 137 }),
        nodes: nodes(undefined, [base]).layer,
      }),
    ),
  );

  it.effect("opens the window that a browser refused, by the button when nothing else can", () =>
    Effect.gen(function* () {
      const one = yield* showing("one", { kind: "passkey" });
      yield* Effect.gen(function* () {
        const page = yield* show((h) => Button(h));
        yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
        yield* turn;
        yield* one.yes;
        yield* signing;
        yield* one.window;
        yield* page.press("0xf39F");
        assert.deepStrictEqual(one.did, ["open"]);
      }).pipe(own([one.wallet]));
    }),
  );

  it.effect("says what waits in the wallet, with the button that opens it", () =>
    Effect.gen(function* () {
      const one = yield* showing("one", { kind: "passkey" });
      yield* Effect.gen(function* () {
        const page = yield* show((h) => h.div(Button(h), Request(h)));
        yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
        yield* turn;
        yield* one.yes;
        yield* signing;
        const said = () => page.find(".request")?.textContent;
        assert.strictEqual(said(), "");
        yield* after("1 second");
        assert.include(said(), "Review the message in one");
        assert.isFalse(page.has("Open one"));
        yield* one.window;
        yield* page.press("Open one");
        assert.deepStrictEqual(one.did, ["open"]);
        yield* page.press("Close");
        assert.strictEqual(said(), "");
        yield* page.press("0xf39F");
        assert.deepStrictEqual(one.did, ["open"], "the first press says it again");
        assert.include(said(), "Open one");
      }).pipe(own([one.wallet]));
    }),
  );
});

describe("a part", () => {
  it.effect("says its words in the language of the app, or those of its page", () =>
    Effect.gen(function* () {
      const page = yield* show((h) =>
        Headless.WalletButton(h, {
          props: { language: fr },
          onEmit: () => undefined,
          view: ({ button }) =>
            h.div(button(h.button), button(h.button).children(h.b("Come in"), "!")),
        }),
      );
      const words = [...page.container.querySelectorAll("button")].map((b) => b.innerHTML);
      assert.deepStrictEqual(words, ["Connecter un portefeuille", "<b>Come in</b>!"]);
    }).pipe(own([])),
  );

  it.effect("says in English what a language does not have", () =>
    Effect.gen(function* () {
      const language = { locale: "nl", "selector.title": "Verbind een portemonnee" };
      const page = yield* show((h) => List(h, { language }));
      assert.include(page.text(), "Verbind een portemonnee");
      assert.isTrue(page.has("All wallets") || page.text().includes("No wallet"));
    }).pipe(own([])),
  );

  it.effect("is there for as long as it is of use", () => {
    const many = Array.from({ length: 8 }, (_, at) => wallet(`w${at}`).wallet);
    return Effect.gen(function* () {
      const page = yield* show((h) => List(h));
      assert.isFalse(page.has("Back"), "there is nothing before the first screen");
      assert.isNull(page.find("input"));
      yield* page.press("All wallets");
      assert.isNotNull(page.find("input[type=search]"));
      assert.isFalse(page.has("All wallets"));
      yield* page.press("Back");
      assert.isNull(page.find("input"));
    }).pipe(own(many));
  });

  it.effect("sends no form, and says to a screen reader what a screen says", () => {
    const many = Array.from({ length: 8 }, (_, at) => wallet(`w${at}`).wallet);
    return Effect.gen(function* () {
      const page = yield* show((h) => h.form(Button(h), List(h), Account(h), Networks(h)));
      yield* page.press("All wallets");
      const types = [...page.container.querySelectorAll("button")].map(({ type }) => type);
      assert.deepStrictEqual(new Set(types), new Set(["button"]));
      const text = page.find("section p[role=status]");
      assert.strictEqual(text?.textContent, "", "it is there before it says something");
    }).pipe(own(many));
  });

  it.effect("is told that it is on the wrong element, also while it is not there", () =>
    Effect.gen(function* () {
      const said: Array<string> = [];
      yield* show((h) =>
        Headless.WalletList(h, {
          ...none,
          view: ({ back }) => {
            try {
              back(h.div as never);
            } catch (error) {
              said.push(String(error));
            }
            return h.div(back(h.button) === undefined ? "none" : "one");
          },
        }),
      );
      assert.include(said[0], "button");
    }).pipe(own([])),
  );

  it.effect("that is a title takes the focus of a dialog, and of no page that opens", () =>
    Effect.gen(function* () {
      const takes = Effect.fnUntraced(function* (props: Headless.WalletAccountProps) {
        const page = yield* show((h) => Account(h, props));
        return page.find("h2")?.hasAttribute("autofocus");
      });
      assert.strictEqual(yield* takes({}), false);
      assert.strictEqual(yield* takes({ inDialog: true }), true);
      const page = yield* show((h) => Button(h));
      yield* page.press("0xf39F");
      assert.isTrue(page.find("h2")?.hasAttribute("autofocus"), "in a panel of the button");
    }).pipe(own([wallet("one").wallet], { initial: connected() })),
  );

  it.effect("goes back where the page says that there is something", () =>
    Effect.gen(function* () {
      const said: Array<string> = [];
      const Page = Html.component({
        name: "Page",
        model: Schema.Null,
        message: Headless.WalletListEvents,
      }).make({
        init: () => null,
        update: ($, { _tag }) => {
          said.push(_tag);
          return $.model;
        },
        view: (h) =>
          h.main(
            Headless.WalletList(h, {
              props: { canGoBack: true },
              onEmit: (event) => event,
              view: ({ back, close }) => h.div(back(h.button), close(h.button)),
            }),
          ),
      });
      const page = yield* draw(Page, {});
      yield* page.press("Back");
      yield* page.press("Close");
      assert.deepStrictEqual(said, ["RequestedBack", "RequestedClose"]);
    }).pipe(own([])),
  );
});

describe("what a stranger gave", () => {
  const evil = "javascript:alert(1)";

  it.effect("is no link that runs in the page", () => {
    const at = (id: string, site: string) => ({
      ...wallet(id, { kind: "phone" }).wallet,
      get: { site },
    });
    const wallets = [at("one", evil), at("two", "https://two.example")];
    return Effect.gen(function* () {
      const page = yield* show((h) => List(h));
      yield* page.press("I don’t have a wallet");
      const links = [...page.container.querySelectorAll("a")];
      assert.deepStrictEqual(
        links.map((a) => a.href),
        ["https://two.example/"],
      );
      const code = yield* show((h) =>
        Headless.WalletCode(h, {
          props: { request: 1, opens: { link: evil } },
          view: ({ link }) => h.div(link(h.a) ?? "none"),
        }),
      );
      assert.strictEqual(code.text(), "none");
    }).pipe(own(wallets));
  });

  it.effect("is no explorer that runs in the page", () =>
    Effect.gen(function* () {
      const page = yield* show((h) => Account(h));
      assert.include(page.text(), "0xf39F");
      assert.isNull(page.find("a"));
    }).pipe(
      own([wallet("one", { isKnown: true }).wallet], {
        initial: connected(),
        nodes: nodes(undefined, [{ ...mainnet, explorers: [{ name: "Evil", url: evil }] }]).layer,
      }),
    ),
  );

  it.effect("is the picture of an account, whose server is not told of the page", () => {
    const one = wallet("one");
    const picture = "https://pictures.example/a.png";
    return Effect.gen(function* () {
      const page = yield* show((h) => h.div(List(h), Account(h), Networks(h)));
      const policyOf = (selector: string) =>
        page.container.querySelector(selector)!.getAttribute("referrerpolicy");
      // the server of a logo knows the site, as with the button that is drawn
      assert.isNull(policyOf("button img"));
      yield* page.press("one");
      yield* one.yes;
      yield* turn;
      assert.strictEqual(policyOf(`img[src="${picture}"]`), "no-referrer");
    }).pipe(own([one.wallet], { profile: () => Effect.succeed({ picture }) }));
  });

  it.effect("is the picture of an account, which is never shown for another one", () => {
    const one = wallet("one", { accounts: [alice, bob] });
    const profile = (address: string) =>
      Effect.succeed({ picture: `https://pictures.example/${address}.png` });
    return Effect.gen(function* () {
      const page = yield* show((h) => Account(h));
      const ui = yield* WalletUi.WalletUi;
      yield* ui.pick("one");
      yield* turn;
      yield* one.yes;
      yield* turn;
      const img = page.find("img") as HTMLImageElement;
      const before: Array<string | null> = [];
      new MutationObserver((all) => before.push(...all.map(({ oldValue }) => oldValue))).observe(
        img,
        { attributeFilter: ["src"], attributeOldValue: true },
      );
      assert.include(img.src, alice);
      yield* one.has([bob, alice]);
      yield* turn;
      assert.include(before, null, "that of the first is gone before the other has come");
      assert.include(img.src, bob);
      img.dispatchEvent(new Event("error"));
      assert.strictEqual(img.src, addressOf(landscape(bob)));
      yield* one.has([alice, bob]);
      yield* turn;
      assert.include(img.src, alice);
    }).pipe(own([one.wallet], { profile }));
  });

  it.effect("is a picture that did not load, which another one takes the place of", () => {
    const icon = "https://pictures.example/none.png";
    return Effect.gen(function* () {
      const page = yield* show((h) => List(h));
      assert.strictEqual((page.find("img") as HTMLImageElement).src, noLogo);
    }).pipe(own([{ ...wallet("one").wallet, icon }]));
  });

  it.effect("is two wallets of one name, which say who they are", () => {
    const [one, two] = [wallet("com.one"), wallet("org.two")].map(({ wallet }) => ({
      ...wallet,
      name: "Same",
    }));
    return Effect.gen(function* () {
      const page = yield* show((h) => List(h));
      const names = [...page.container.querySelectorAll("button span")].map((s) => s.textContent);
      assert.deepStrictEqual(names, ["Same com.one", "Same org.two"]);
    }).pipe(own([one!, two!]));
  });

  it.effect(
    "is an address of the last visit, which is not copied before the wallet says yes",
    () => {
      const silent = listed("one", {
        ...MockProvider.make([]),
        request: () => new Promise(() => {}),
      });
      return Effect.gen(function* () {
        const page = yield* show((h) => Account(h));
        const copy = page.find("button") as HTMLButtonElement;
        assert.include(page.text(), "0xf39F");
        assert.strictEqual(copy.textContent, "Checking your wallet");
        assert.isTrue(copy.disabled);
      }).pipe(own([silent], { initial: reconnecting() }));
    },
  );
});

describe("the functions of the state", () => {
  const { accountOf, networkScreenOf, networksOf, requestOf, screenOf, walletsOf } = Headless;
  const names = (all: ReadonlyArray<{ readonly name: string }>) => all.map(({ name }) => name);

  it("show the wallets, and what the one that was picked asks for", () => {
    const state = known(asked("phone", { shows: code(true) }));
    assert.deepStrictEqual(names(walletsOf(state)), names(state.wallets));
    assert.strictEqual(screenOf(state)._tag, "Wallets");
    const scan = screenOf(state, "phone");
    assert.deepInclude(scan, { _tag: "Scan", title: "Scan with Phone" });
    assert.strictEqual(scan.code?.request, 1);
    const app = screenOf(state, "phone", { system: "ios", language: fr });
    assert.deepInclude(app, { _tag: "App", title: "Confirmer dans Phone" });
    assert.deepInclude(app.action, { text: "Ouvrir Phone", isReady: true });
    const early = screenOf(known(asked("phone")), "phone", { system: "ios" });
    assert.deepInclude(
      early.action,
      { text: "Open Phone", isReady: false },
      "its link has to come",
    );
  });

  it("offer the last wallet first, in the list and on its first screen", () => {
    const state = known({ connection: { _tag: "Disconnected", left: "phone" } });
    const first = ["Phone", "One", "Two", "Key", "WalletConnect"];
    assert.deepStrictEqual(names(walletsOf(state)), first);
    assert.deepStrictEqual(names(screenOf(state).wallets), first);
    assert.strictEqual(state.wallets[0]?.id, "one");
  });

  it("show the account and the networks", () => {
    assert.isUndefined(accountOf(known()));
    const state = known({ connection: connected() });
    assert.deepInclude(accountOf(state), { address: alice, short: "0xf39F…2266" });
    assert.deepStrictEqual(names(networksOf(state)), ["Ethereum", "Base"]);
    assert.deepStrictEqual(
      networksOf(state).map(({ isCurrent }) => isCurrent),
      [true, false],
    );
    assert.strictEqual(networkScreenOf(state)._tag, "Networks");
    const refused = { moving: { chainId: 8453, failure: { reason: "refused" } } } as const;
    const failed = networkScreenOf(known({ connection: connected(), ...refused }), 8453);
    assert.deepInclude(failed, { _tag: "Failed", title: "Base" });
    assert.strictEqual(failed.action?.text, "Try again");
  });

  it("show all of them again once nobody is asked for the one that was picked", () => {
    assert.strictEqual(screenOf(known(), "one")._tag, "Wallets");
    const picked = { picked: { wallet: "one", failure: null } } as const;
    assert.strictEqual(screenOf(known(picked), "one")._tag, "Confirm");
    assert.strictEqual(screenOf(known(picked), "two")._tag, "Wallets");
    const here = { connection: connected() };
    assert.strictEqual(networkScreenOf(known(here), 8453)._tag, "Networks");
    const moving = { ...here, moving: { chainId: 8453, failure: null } } as const;
    assert.strictEqual(networkScreenOf(known(moving), 8453)._tag, "Confirm");
  });

  it("say what waits in the wallet", () => {
    assert.isUndefined(requestOf(known()));
    const waits7 = (shows: Parameters<typeof waits>[2]) =>
      requestOf(known({ connection: connected(), ...waits(7, "Sign", shows) }));
    assert.deepInclude(waits7(null), { _tag: "Wait", title: "Review the message in One" });
    assert.strictEqual(waits7(refusedWindow)?.action?.text, "Open One");
  });

  it.effect("have what a press does", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const { get, pick } = yield* WalletUi.WalletUi;
      yield* pick("one");
      yield* turn;
      yield* one.no;
      const failed = screenOf(yield* get, "one");
      assert.deepInclude(failed, { _tag: "Failed", failure: { reason: "refused" } });
      yield* failed.action!.run;
      yield* turn;
      assert.deepStrictEqual(one.asked, ["eth_requestAccounts"]);
      assert.strictEqual(screenOf(yield* get, "one")._tag, "Confirm");
    }).pipe(own([one.wallet]));
  });
});

describe("a program that asks for the connection", () => {
  const warning =
    "WalletUi.connect waits for a list of wallets, and no component of this page shows one";

  it.effect("waits for a list that comes later, and says that there is none", () => {
    const one = wallet("one");
    const { layer, lines } = logged();
    return Effect.gen(function* () {
      const program = yield* waiting;
      yield* after("900 millis");
      assert.deepStrictEqual(lines, []);
      yield* after("5 seconds");
      assert.deepStrictEqual(lines, [[warning]], "once");
      assert.strictEqual(told(program), "waits");
      const page = yield* show((h) => Button(h));
      yield* after("100 millis");
      yield* page.press("one");
      yield* one.yes;
      assert.strictEqual(told(program), "one");
    }).pipe(own([one.wallet]), Effect.provide(layer));
  });

  it.effect("has the account that the page connects by itself", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const program = yield* waiting;
      yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
      yield* turn;
      yield* one.yes;
      assert.strictEqual(told(program), "one");
    }).pipe(own([one.wallet]));
  });

  it.effect("is refused once the person closes the list", () =>
    Effect.gen(function* () {
      const page = yield* show((h) => Button(h));
      const program = yield* waiting;
      assert.isTrue(page.has("Close"));
      yield* page.press("Close");
      assert.strictEqual(told(program), "SignerRejected");
    }).pipe(own([wallet("one").wallet])),
  );

  it.effect("closes the list as it is interrupted, and opens none that comes later", () =>
    Effect.gen(function* () {
      const program = yield* waiting;
      yield* Fiber.interrupt(program);
      const page = yield* show((h) => Button(h));
      yield* after("2 seconds");
      assert.isFalse(page.has("Close"));
    }).pipe(own([wallet("one").wallet])),
  );

  it.effect("keeps its list as the button goes, in the next one", () =>
    Effect.gen(function* () {
      const program = yield* waiting;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const page = yield* show((h) => Button(h));
          yield* after("100 millis");
          assert.isTrue(page.has("Close"));
        }),
      );
      const next = yield* show((h) => Button(h));
      yield* after("200 millis");
      assert.isTrue(next.has("Close"));
      assert.strictEqual(told(program), "waits");
    }).pipe(own([wallet("one").wallet])),
  );

  it.effect("and one that opens a panel, are told when nothing shows it", () => {
    const one = wallet("one");
    const { layer, lines } = logged();
    return Effect.gen(function* () {
      yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
      yield* turn;
      yield* one.yes;
      const opened = yield* Effect.forkScoped(WalletUi.open("account"));
      yield* after("2 seconds");
      assert.isDefined(opened.pollUnsafe(), "it does not wait");
      assert.deepStrictEqual(lines, [
        ['WalletUi has the panel "account" to open, and no component of this page shows it'],
      ]);
      const page = yield* show((h) => Button(h));
      yield* after("2 seconds");
      assert.isFalse(page.has("Close"), "it is not for later");
    }).pipe(own([one.wallet]), Effect.provide(layer));
  });

  it.effect("for a signature says that the page has no button for the wallet", () =>
    Effect.gen(function* () {
      const one = yield* showing("one", { kind: "passkey" });
      const { layer, lines } = logged();
      yield* Effect.gen(function* () {
        yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
        yield* turn;
        yield* one.yes;
        yield* signing;
        yield* one.window;
        yield* after("5 seconds");
        assert.deepStrictEqual(lines, [
          [
            "The wallet opens by a press on the page, and no component of this page has the button for it",
          ],
        ]);
        const page = yield* show(Request);
        yield* after("1 second");
        yield* page.press("Open one");
        assert.deepStrictEqual(one.did, ["open"]);
      }).pipe(own([one.wallet]), Effect.provide(layer));
    }),
  );
});
