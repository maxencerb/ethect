// @vitest-environment happy-dom
/** The code of a wallet. A key is in it: the page draws it at once, and writes it nowhere. */
import { inspect } from "node:util";
import { afterEach, assert, beforeEach, describe, it, vi } from "@effect/vitest";
import { Effect, Logger, Redacted, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { MessageLog, Route, Router, UiSchema } from "effect/ui";
import { BrowserHost, Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { secret } from "../gallery/data.ts";
import { WalletCode, WalletCodeProps } from "../src/headless/WalletCode.ts";
import type { Code } from "../src/internal/data.ts";
import { en } from "../src/locales.ts";
import { WalletButton } from "../src/WalletButton.ts";
import { WalletList } from "../src/WalletList.ts";
import * as WalletUi from "../src/WalletUi.ts";
import { page, showing, state, turn } from "./app.ts";
import { draw } from "./drawn.ts";

const KEY = "8f01097ec8237e49eafcbcde26d8060922ca85c7f04bbba0b9f470a8bdb4d790";
const uri = `wc:1743646e@2?symKey=${KEY}`;
const link = `https://phone.example/wc?uri=${encodeURIComponent(uri)}`;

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

const ui = WalletUi.WalletUi;
const pick = Effect.andThen(
  ui.use((ui) => ui.pick("phone")),
  turn,
);

/** The code, as an app draws it. */
const Drawn = Html.component({
  name: "Drawn",
  props: WalletCodeProps,
  model: Schema.Null,
  message: UiSchema.TaggedEnum({ Nothing: {} }),
}).make({
  init: () => null,
  update: { Nothing: () => null },
  view: (h) =>
    WalletCode(h, {
      props: h.props,
      view: ({ link, picture }) => h.div(picture(h.img), link(h.a)),
    }),
});
/** The request that waits: they are counted for the whole page. */
const request = Effect.map(state, ({ waiting }) => waiting!.id);

/** A page whose person has asked for the code of a wallet. The test gets the wallet. */
const asked = <A, E, R>(
  test: (phone: Effect.Success<ReturnType<typeof showing>>) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const phone = yield* showing("phone");
    yield* Effect.andThen(pick, test(phone)).pipe(
      page({ wallets: [phone.wallet] }),
      Effect.provide(logger),
    );
  });

describe("the picture and the link", () => {
  for (const opens of ["nothing", "code", "link"] as const) {
    it(`are of the request that they are for, and of no other: ${opens}`, () => {
      const s = HtmlScene.start(Drawn, { request: secret.id, opens });
      const has = (role: "img" | "link", name?: string) =>
        s.all(HtmlLocator.role(role, name === undefined ? {} : { name })).length === 1;
      const isThere = () => [has("img", en["qr.alt"]), has("link")];
      assert.deepStrictEqual(isThere(), [false, false]);
      s.givenChild(WalletCode, { code: { ...secret, id: 2 } });
      assert.deepStrictEqual(isThere(), [false, false]);
      s.givenChild(WalletCode, { code: secret });
      assert.deepStrictEqual(isThere(), [opens !== "link", opens !== "nothing"]);
    });
  }

  for (const opens of ["code", "link"] as const) {
    it.effect(`are not given up once they are pressed, since an app has them: ${opens}`, () =>
      asked((phone) =>
        Effect.gen(function* () {
          yield* phone.code(link, uri);
          const code = yield* draw(Drawn, { opens, request: yield* request });
          const pressed = code.find("a")!;
          assert.strictEqual(pressed.getAttribute("href"), opens === "code" ? uri : link);
          (pressed as HTMLElement).click();
          yield* turn;
          yield* ui.use((ui) => ui.leave);
          yield* turn;
          assert.deepStrictEqual(phone.did, []);
        }),
      ),
    );
  }
});

describe("what the service says of it", () => {
  it.effect("is the code of the request that waits, until there is none", () =>
    asked((phone) =>
      Effect.gen(function* () {
        const codes: Array<Code | null> = [];
        const { code, leave } = yield* ui;
        yield* Effect.forkScoped(
          Stream.runForEach(code, (one) => Effect.sync(() => codes.push(one))),
        );
        yield* phone.code(link, uri);
        const first = { id: yield* request, uri: Redacted.make(uri), link: Redacted.make(link) };
        assert.deepStrictEqual(codes, [null, first]);
        yield* phone.no;
        // the wallet shows the same for the next one: it is another request
        yield* pick;
        assert.deepStrictEqual(codes.slice(2), [null, { ...first, id: yield* request }]);
        assert.notStrictEqual(yield* request, first.id);
        yield* leave;
        yield* turn;
        assert.deepStrictEqual(codes.slice(4), [null]);
      }),
    ),
  );
});

/** Whether the key is in it, however deep. A `Redacted` says that it is one, and no more. */
const hasKey = (value: unknown) =>
  inspect(value, {
    depth: Number.POSITIVE_INFINITY,
    maxArrayLength: null,
    maxStringLength: null,
  }).includes(KEY);

describe("the key", () => {
  const picture = "[role=img]";

  it.effect("is drawn as it comes, with no time in between", () =>
    asked((phone) =>
      Effect.gen(function* () {
        const before = yield* draw(WalletList, {});
        assert.isNull(before.find(picture));
        yield* phone.code(link, uri);
        assert.isNotNull(before.find(picture));
        // and in a list that opens on it
        const after = yield* draw(WalletList, {});
        assert.isNotNull(after.find(picture));
      }),
    ),
  );

  it.effect("is not in the page of a server", () =>
    asked((phone) =>
      Effect.gen(function* () {
        yield* phone.code(link, uri);
        for (const component of [WalletButton, WalletList]) {
          const sent = yield* HtmlServer.renderToHtml(component as typeof WalletList, {});
          assert.include(sent.html, "ethect");
          assert.isFalse(hasKey([sent.html, HtmlServer.serializeState(sent.state)]));
        }
      }),
    ),
  );

  it.effect("is not in the log that the devtools of effect/ui read", () => {
    const log = MessageLog.makeMemory();
    return asked((phone) =>
      Effect.gen(function* () {
        const list = yield* draw(WalletList, {});
        yield* phone.code(link, uri);
        yield* list.press("Copy link");
        const { encode } = MessageLog.makeEncoder();
        const sent = log.entries().map(encode);
        assert.isTrue(JSON.stringify(sent).includes('"ChangedCode"'));
        assert.isFalse(hasKey([sent, JSON.stringify(sent)]));
      }).pipe(Effect.provideService(MessageLog.MessageLog, log)),
    );
  });

  it.effect("is not in a failure", () => {
    /** The view of an app, which throws as it has the code. */
    const Broken = Html.component({
      name: "Broken",
      props: WalletCodeProps,
      model: Schema.Null,
      message: UiSchema.TaggedEnum({ Nothing: {} }),
    }).make({
      init: () => null,
      update: { Nothing: () => null },
      view: (h) =>
        WalletCode(h, {
          props: h.props,
          view: ({ uri }) => {
            if (uri !== undefined) throw new Error("Broken");
            return h.span("Soon");
          },
        }),
    });
    return asked((phone) =>
      Effect.gen(function* () {
        const code = yield* draw(Broken, { opens: "code", request: yield* request });
        assert.include(code.text(), "Soon");
        assert.isEmpty(said);
        yield* phone.code(link, uri);
        assert.isNotEmpty(said);
        assert.isFalse(hasKey(said));
      }),
    );
  });
});

// --- the history of the browser -----------------------------------------------------------------

const routes = Route.union({ Shop: Route.make("/"), Basket: Route.make("/basket") });

/** The first page of an app, with what a page of effect/ui keeps for who comes back. */
const Shop = Html.component({
  name: "Shop",
  props: Schema.Struct({}),
  model: Schema.Struct({ apples: Schema.Number }),
  message: UiSchema.TaggedEnum({ Took: {} }),
}).make({
  init: () => ({ apples: 0 }),
  update: { Took: ($) => $.evolve({ apples: (apples) => apples + 1 }) },
  view: (h, { apples }) =>
    h.main(
      h.button.on("click", { _tag: "Took" }).children(`${apples} apples`),
      WalletButton(h, {}),
      WalletList(h, {}),
    ),
});

const ChangedRoute = UiSchema.TaggedEnum({ ChangedRoute: { route: routes } });
const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: routes }),
  model: Schema.Struct({ route: routes }),
  message: ChangedRoute,
}).make({
  init: ($) => ({ route: $.props.route }),
  update: { ChangedRoute: (_, { route }) => ({ route }) },
  subscriptions: ({ model }) => [
    Router.subscription(routes, model.route, (route) => ChangedRoute.ChangedRoute({ route })),
  ],
  view: (h, { route }) =>
    routes.match(route, { Shop: () => Shop(h, {}), Basket: () => h.main("Your basket") }),
});

describe("who goes to another page, and comes back", () => {
  it.effect("left no key in the history, and finds nothing open", () => {
    const history = Router.memoryHistory("/");
    const written: Array<unknown> = [];
    const kept: Router.History = {
      ...history,
      push: (url, state) => {
        written.push(state);
        history.push(url, state);
      },
      replace: (url, state) => {
        written.push(state);
        history.replace(url, state);
      },
    };
    return asked((phone) =>
      Effect.gen(function* () {
        const container = document.createElement("div");
        document.body.append(container);
        const { route } = yield* Router.props(routes);
        yield* BrowserHost.mountEffect(App, { route }, container, {});
        yield* turn;
        const press = (name: string) =>
          Effect.andThen(
            Effect.sync(() =>
              [...document.querySelectorAll("button")]
                .find((button) => button.textContent.includes(name))!
                .click(),
            ),
            turn,
          );
        yield* press("0 apples");
        yield* press("Connecting");
        yield* phone.code(link, uri);
        assert.lengthOf(document.querySelectorAll("[role=img]"), 2);
        yield* TestClock.adjust("2 seconds");

        yield* Router.Router.use((router) => router.push(routes.Basket()));
        yield* turn;
        assert.strictEqual(container.textContent, "Your basket");
        assert.include(JSON.stringify(written), '"apples":1');
        assert.isFalse(hasKey(written));

        history.go(-1);
        yield* turn;
        assert.include(container.textContent, "1 apples");
        assert.isNull(document.querySelector("dialog, [role=dialog]"));
      }).pipe(Effect.provide(Router.memory({ routes, history: kept }))),
    );
  });
});
