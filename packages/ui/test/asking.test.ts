/** What a press on a wallet starts, and what is left of it when the list closes. */
import { assert, describe, it } from "@effect/vitest";
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  Schema,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import { TestClock } from "effect/testing";
import { Connection, Signer, Wallets } from "@ethect/core";
import { State } from "../src/internal/data.ts";
import * as WalletUi from "../src/WalletUi.ts";
import { alice, bob, nodes, page, showing, state, turn, wallet, watched } from "./app.ts";

const pick = (id: string) =>
  Effect.andThen(
    WalletUi.WalletUi.use((ui) => ui.pick(id)),
    turn,
  );
/** The list is closed. */
const leave = Effect.andThen(
  WalletUi.WalletUi.use((ui) => ui.leave),
  turn,
);
const move = (chainId: number) =>
  Effect.andThen(
    WalletUi.WalletUi.use((ui) => ui.move(chainId)),
    turn,
  );

/** What a state says of the wallets, in short. */
const brief = ({ connection, moving, picked }: State) =>
  [
    connection._tag,
    picked && `${picked.wallet}: ${picked.failure?.reason ?? "asked"}`,
    moving && `${moving.chainId}: ${moving.failure ?? "asked"}`,
  ].filter((part) => part !== null);

describe("a press on a wallet", () => {
  it.effect("asks it, and connects it once its person says yes", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const seen = yield* watched;
      yield* pick("one");
      assert.deepStrictEqual(one.asked, ["eth_requestAccounts"]);
      assert.deepStrictEqual(brief(seen.at(-1)!), ["Connecting", "one: asked"]);
      assert.strictEqual(seen.at(-1)!.waiting?.for, "Connect");
      yield* one.yes;
      assert.deepStrictEqual(brief(seen.at(-1)!), ["Connected"]);
      // whichever is heard of first, no state says both
      for (const { connection, picked } of seen) {
        assert.isTrue(connection._tag !== "Connected" || picked === null);
      }
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("says why it is not connected, until it is asked again", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      yield* pick("one");
      yield* one.no;
      assert.deepStrictEqual(brief(yield* state), ["Disconnected", "one: refused"]);
      yield* pick("one");
      assert.deepStrictEqual(brief(yield* state), ["Connecting", "one: asked"]);
      yield* one.fails({ code: -32603, message: " It broke. " });
      const { picked } = yield* state;
      assert.deepStrictEqual(picked?.failure, { reason: "unknown", words: "It broke." });
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("does not ask a wallet twice", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      yield* pick("one");
      yield* pick("one");
      assert.deepStrictEqual(one.asked, ["eth_requestAccounts"]);
      yield* one.yes;
      yield* pick("one");
      assert.deepStrictEqual(one.asked, []);
      assert.deepStrictEqual(brief(yield* state), ["Connected"]);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("on another wallet takes the place of the first, whose late no says nothing", () => {
    const [one, two] = [wallet("one"), wallet("two", { accounts: [bob] })];
    return Effect.gen(function* () {
      yield* pick("one");
      yield* pick("two");
      assert.deepStrictEqual(brief(yield* state), ["Connecting", "two: asked"]);
      yield* one.no;
      assert.deepStrictEqual(brief(yield* state), ["Connecting", "two: asked"]);
      yield* two.yes;
      const { connection } = yield* state;
      assert.deepInclude(connection, { _tag: "Connected", wallet: "two", accounts: [bob] });
    }).pipe(page({ wallets: [one.wallet, two.wallet] }));
  });

  it.effect("keeps the account there is until another wallet says yes", () => {
    const [one, two] = [wallet("one"), wallet("two", { accounts: [bob] })];
    return Effect.gen(function* () {
      yield* pick("one");
      yield* one.yes;
      yield* pick("two");
      const { connection } = yield* state;
      assert.strictEqual(connection._tag, "Connecting");
      yield* two.no;
      const after = yield* state;
      assert.deepStrictEqual(brief(after), ["Connected", "two: refused"]);
      assert.deepInclude(after.connection, { wallet: "one" });
    }).pipe(page({ wallets: [one.wallet, two.wallet] }));
  });

  it.effect("takes the place of a wallet that the app itself asks", () => {
    const [one, two] = [wallet("one"), wallet("two")];
    return Effect.gen(function* () {
      yield* Effect.forkScoped(Effect.exit(Connection.connect(one.wallet)));
      yield* turn;
      yield* pick("two");
      yield* two.yes;
      assert.deepInclude((yield* state).connection, { _tag: "Connected", wallet: "two" });
    }).pipe(page({ wallets: [one.wallet, two.wallet] }));
  });

  it.effect("that said no is forgotten once the app asks one itself: that one waits", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      yield* pick("one");
      yield* one.no;
      assert.deepStrictEqual(brief(yield* state), ["Disconnected", "one: refused"]);
      yield* Effect.forkScoped(Effect.exit(Connection.connect(one.wallet)));
      assert.deepStrictEqual(brief(yield* state), ["Connecting"]);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("on a wallet that dies says so, and does not have it asked for ever", () =>
    Effect.gen(function* () {
      yield* pick("one");
      const { picked } = yield* state;
      assert.strictEqual(picked?.failure?.reason, "unknown");
    }).pipe(page({ wallets: [{ id: "one", name: "one", provider: Effect.die("boom") }] })),
  );

  it.effect("tells the developer what broke: no refusal, and nothing of an answer", () => {
    const [one, two] = [wallet("one"), wallet("two", { accounts: ["a secret" as typeof alice] })];
    const lines: Array<string> = [];
    const logger = Logger.make(({ cause, message }) => {
      lines.push(`${JSON.stringify(message)} ${Cause.pretty(cause)}`);
    });
    return Effect.gen(function* () {
      yield* pick("one");
      yield* one.no;
      assert.deepStrictEqual(lines, []);
      yield* pick("one");
      yield* one.fails({ code: -32603, message: "It broke" });
      assert.lengthOf(lines, 1);
      assert.include(lines[0], "one did not connect");
      yield* pick("two");
      yield* two.yes;
      assert.lengthOf(lines, 2);
      assert.include(lines[1], "in a shape that cannot be read");
      assert.notInclude(lines[1], "a secret");
    }).pipe(page({ wallets: [one.wallet, two.wallet] }), Effect.provide(Logger.layer([logger])));
  });

  it.effect("on a wallet that is not in the list any more does nothing", () =>
    Effect.gen(function* () {
      yield* pick("gone");
      assert.deepStrictEqual(brief(yield* state), ["Disconnected"]);
    }).pipe(page({ wallets: [] })),
  );

  it.effect(
    "has said that the wallet is asked once it is over, also as something else changes",
    () => {
      const [one, two] = [wallet("one"), wallet("two")];
      return Effect.gen(function* () {
        const ui = yield* WalletUi.WalletUi;
        const said = yield* Effect.forkScoped(
          ui.changes.pipe(
            Stream.filter(({ picked }) => picked?.failure?.reason === "refused"),
            Stream.mapEffect(() => Effect.andThen(ui.pick("two"), ui.get)),
            Stream.runHead,
          ),
        );
        yield* pick("one");
        yield* one.no;
        const now = Option.getOrThrow(yield* Fiber.join(said));
        assert.deepStrictEqual(now.picked, { wallet: "two", failure: null });
      }).pipe(page({ wallets: [one.wallet, two.wallet] }));
    },
  );

  it.effect("ends with the page, and not before", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const connection = yield* Connection.Connection;
      const scope = yield* Scope.make();
      const ui = yield* Layer.buildWithScope(WalletUi.layer(), scope);
      // the component that asks is gone at once
      yield* Effect.scoped(
        Effect.forkScoped(Effect.provide(pick("one"), ui)).pipe(Effect.andThen(turn)),
      );
      assert.strictEqual((yield* connection.get)._tag, "Connecting");
      yield* Scope.close(scope, Exit.void);
      yield* turn;
      assert.strictEqual((yield* connection.get)._tag, "Disconnected");
    }).pipe(page({ wallets: [one.wallet] }));
  });
});

describe("a list that is closed", () => {
  it.effect("leaves an extension asked, which may still say yes", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const seen = yield* watched;
      yield* pick("one");
      yield* leave;
      assert.deepStrictEqual(brief(seen.at(-1)!), ["Connecting", "one: asked"]);
      yield* one.yes;
      assert.deepStrictEqual(brief(seen.at(-1)!), ["Connected"]);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("forgets a failure, and gives nothing up with it", () => {
    const [one, two] = [wallet("one"), wallet("two")];
    return Effect.gen(function* () {
      yield* pick("one");
      yield* one.yes;
      yield* pick("two");
      yield* two.no;
      yield* leave;
      assert.deepStrictEqual(brief(yield* state), ["Connected"]);
    }).pipe(page({ wallets: [one.wallet, two.wallet] }));
  });

  it.effect("gives up a code that nobody has", () =>
    Effect.gen(function* () {
      const phone = yield* showing("phone");
      yield* Effect.gen(function* () {
        const seen = yield* watched;
        yield* pick("phone");
        yield* phone.code("https://phone.app/wc?uri=1");
        assert.deepStrictEqual(seen.at(-1)!.waiting?.shows, { _tag: "Code", hasLink: true });
        yield* leave;
        assert.deepStrictEqual(phone.did, ["cancel"]);
        assert.deepStrictEqual(brief(seen.at(-1)!), ["Disconnected"]);
        assert.isNull(seen.at(-1)!.waiting);
      }).pipe(page({ wallets: [phone.wallet] }));
    }),
  );

  it.effect("gives up a code that is on its way, since nobody would see it", () =>
    Effect.gen(function* () {
      const phone = yield* showing("phone");
      yield* Effect.gen(function* () {
        yield* watched;
        yield* pick("phone");
        yield* leave;
        assert.deepStrictEqual(phone.did, ["cancel"]);
        assert.deepStrictEqual(brief(yield* state), ["Disconnected"]);
      }).pipe(page({ wallets: [phone.wallet] }));
    }),
  );

  it.effect("gives up a code on its way of any wallet, or after one that went to an app", () =>
    Effect.gen(function* () {
      const [phone, any] = [yield* showing("phone"), yield* showing("any", { kind: "any" })];
      yield* Effect.gen(function* () {
        yield* watched;
        yield* pick("phone");
        yield* phone.code("https://phone.app/wc?uri=1");
        yield* WalletUi.WalletUi.use((ui) => ui.handOver);
        yield* pick("any");
        yield* leave;
        assert.deepStrictEqual(any.did, ["cancel"]);
        assert.deepStrictEqual(brief(yield* state), ["Disconnected"]);
      }).pipe(page({ wallets: [phone.wallet, any.wallet] }));
    }),
  );

  it.effect("leaves a code that went to an app by its link, or by a copy", () =>
    Effect.gen(function* () {
      const phone = yield* showing("phone");
      yield* Effect.gen(function* () {
        const seen = yield* watched;
        yield* pick("phone");
        yield* phone.code("https://phone.app/wc?uri=1");
        yield* WalletUi.WalletUi.use((ui) => ui.handOver);
        yield* leave;
        assert.deepStrictEqual(phone.did, []);
        assert.deepStrictEqual(brief(seen.at(-1)!), ["Connecting", "phone: asked"]);
        yield* phone.yes;
        assert.deepStrictEqual(brief(seen.at(-1)!), ["Connected"]);
      }).pipe(page({ wallets: [phone.wallet] }));
    }),
  );

  it.effect("leaves a code that a wallet took: the person answers there", () =>
    Effect.gen(function* () {
      const phone = yield* showing("phone");
      yield* Effect.gen(function* () {
        const seen = yield* watched;
        yield* pick("phone");
        yield* phone.code();
        yield* phone.hides;
        yield* leave;
        assert.deepStrictEqual(phone.did, []);
        yield* phone.yes;
        assert.deepStrictEqual(brief(seen.at(-1)!), ["Connected"]);
      }).pipe(page({ wallets: [phone.wallet] }));
    }),
  );

  it.effect("gives up the next code, whatever became of the one before", () =>
    Effect.gen(function* () {
      const phone = yield* showing("phone");
      yield* Effect.gen(function* () {
        yield* watched;
        yield* pick("phone");
        yield* phone.code();
        yield* WalletUi.WalletUi.use((ui) => ui.handOver);
        yield* phone.no;
        yield* phone.hides;
        yield* pick("phone");
        yield* phone.code();
        yield* leave;
        assert.deepStrictEqual(phone.did, ["cancel"]);
        assert.deepStrictEqual(brief(yield* state), ["Disconnected"]);
      }).pipe(page({ wallets: [phone.wallet] }));
    }),
  );

  it.effect("leaves a window that the browser refused, which a press opens", () =>
    Effect.gen(function* () {
      const popup = yield* showing("popup", { kind: "passkey" });
      yield* Effect.gen(function* () {
        const ui = yield* WalletUi.WalletUi;
        const seen = yield* watched;
        yield* pick("popup");
        yield* popup.window;
        assert.deepStrictEqual(seen.at(-1)!.waiting?.shows, { _tag: "Window" });
        yield* leave;
        assert.deepStrictEqual(brief(seen.at(-1)!), ["Connecting", "popup: asked"]);
        yield* ui.openWindow;
        assert.deepStrictEqual(popup.did, ["open"]);
        yield* popup.hides;
        yield* ui.openWindow;
        assert.deepStrictEqual(popup.did, ["open"]);
        yield* popup.yes;
        assert.deepStrictEqual(brief(seen.at(-1)!), ["Connected"]);
      }).pipe(page({ wallets: [popup.wallet] }));
    }),
  );
});

describe("a press on a network", () => {
  const connected = Effect.fnUntraced(function* (one: ReturnType<typeof wallet>) {
    yield* pick(one.wallet.id);
    yield* one.yes;
  });

  it.effect("asks the wallet, and is over once it is there", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const seen = yield* watched;
      yield* connected(one);
      yield* move(8453);
      assert.deepStrictEqual(one.asked, ["wallet_switchEthereumChain"]);
      assert.deepStrictEqual(brief(seen.at(-1)!), ["Connected", "8453: asked"]);
      yield* one.yes;
      assert.deepStrictEqual(brief(seen.at(-1)!), ["Connected"]);
      assert.deepInclude(seen.at(-1)!.connection, { chainId: 8453 });
      for (const { connection, moving } of seen) {
        assert.isFalse(
          connection._tag === "Connected" && connection.chainId === moving?.chainId,
          "a network that it is on is not on its way",
        );
      }
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("says why it did not go, until that is forgotten", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const ui = yield* WalletUi.WalletUi;
      yield* connected(one);
      yield* move(8453);
      yield* ui.settle;
      assert.deepStrictEqual(brief(yield* state), ["Connected", "8453: asked"], "it is asked");
      yield* one.no;
      assert.deepStrictEqual(brief(yield* state), ["Connected", "8453: refused"]);
      yield* ui.settle;
      assert.deepStrictEqual(brief(yield* state), ["Connected"]);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("on another network waits for the answer to the first, which is still asked", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const seen = yield* watched;
      yield* connected(one);
      yield* move(8453);
      yield* move(8453);
      const first = seen.at(-1)!.waiting;
      yield* move(10);
      assert.deepStrictEqual(one.asked, ["wallet_switchEthereumChain"]);
      assert.deepStrictEqual(brief(seen.at(-1)!), ["Connected", "10: pending"]);
      assert.deepStrictEqual(seen.at(-1)!.waiting, first, "the page says what is asked");
      yield* one.no;
      assert.deepStrictEqual(brief(seen.at(-1)!), ["Connected"], "there is nothing to answer");
      yield* move(10);
      yield* one.yes;
      assert.deepInclude(seen.at(-1)!.connection, { _tag: "Connected", chainId: 10 });
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("asks once for a network that the wallet still shows, and says its answer", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const ui = yield* WalletUi.WalletUi;
      yield* connected(one);
      yield* move(8453);
      yield* move(10);
      yield* ui.settle;
      yield* move(8453);
      assert.deepStrictEqual(brief(yield* state), ["Connected", "8453: asked"]);
      yield* TestClock.adjust("2 minutes");
      yield* turn;
      assert.deepStrictEqual(one.asked, ["wallet_switchEthereumChain"]);
      yield* one.no;
      assert.deepStrictEqual(brief(yield* state), ["Connected", "8453: refused"]);
      assert.deepStrictEqual(one.asked, [], "a no is the answer to both presses");
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("is still asked, and said, once the wallet has another account", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const ui = yield* WalletUi.WalletUi;
      yield* connected(one);
      yield* move(8453);
      yield* move(10);
      yield* ui.settle;
      yield* one.has([bob]);
      assert.strictEqual((yield* state).waiting?.for, "Switch");
      yield* one.yes;
      assert.deepInclude((yield* state).connection, { chainId: 8453, accounts: [bob] });
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("is still said, and asked once, when the wallet goes somewhere else meanwhile", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      yield* connected(one);
      yield* move(8453);
      yield* one.goes(10);
      assert.deepStrictEqual(brief(yield* state), ["Connected", "8453: asked"]);
      yield* move(8453);
      assert.deepStrictEqual(one.asked, ["wallet_switchEthereumChain"]);
      yield* one.yes;
      assert.deepInclude((yield* state).connection, { chainId: 8453 });
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("asks the wallet that is connected since, whatever the one before was asked", () => {
    const [one, two] = [wallet("one"), wallet("two")];
    return Effect.gen(function* () {
      yield* connected(one);
      yield* move(8453);
      yield* pick("two");
      yield* two.yes;
      yield* move(8453);
      assert.deepStrictEqual(two.asked, ["wallet_switchEthereumChain"]);
    }).pipe(page({ wallets: [one.wallet, two.wallet] }));
  });

  it.effect("says that something else has to be answered first, until it is", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      yield* connected(one);
      yield* Effect.forkScoped(Effect.exit(Connection.switchChain(8453)));
      yield* turn;
      yield* move(10);
      assert.deepStrictEqual(brief(yield* state), ["Connected", "10: pending"]);
      yield* one.no;
      assert.deepStrictEqual(brief(yield* state), ["Connected"], "there is nothing to answer");
      // what another site, or an earlier page, left in the wallet is not known here
      yield* move(10);
      yield* one.fails({ code: -32002, message: "Request already pending" });
      assert.deepStrictEqual(brief(yield* state), ["Connected", "10: pending"]);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("is over when the person goes there in the wallet itself", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const seen = yield* watched;
      yield* connected(one);
      yield* move(8453);
      assert.strictEqual(seen.at(-1)!.waiting?.for, "Switch");
      yield* one.goes(8453);
      assert.deepStrictEqual(brief(yield* state), ["Connected"]);
      assert.isNull(seen.at(-1)!.waiting, "nobody waits for that answer");
      // the prompt that is left is answered too late to say anything
      yield* one.no;
      assert.deepStrictEqual(brief(yield* state), ["Connected"]);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("is over when they leave, or connect another wallet", () => {
    const [one, two] = [wallet("one"), wallet("two")];
    return Effect.gen(function* () {
      const ui = yield* WalletUi.WalletUi;
      yield* connected(one);
      yield* move(8453);
      yield* pick("two");
      yield* two.yes;
      assert.deepStrictEqual(brief(yield* state), ["Connected"]);
      yield* move(8453);
      yield* ui.disconnect;
      assert.deepStrictEqual(brief(yield* state), ["Disconnected"]);
    }).pipe(page({ wallets: [one.wallet, two.wallet] }));
  });

  it.effect("does nothing for a network the app has not, or with nobody connected", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      yield* move(8453);
      assert.deepStrictEqual(brief(yield* state), ["Disconnected"]);
      yield* connected(one);
      yield* move(137);
      assert.deepStrictEqual([brief(yield* state), one.asked], [["Connected"], []]);
    }).pipe(page({ wallets: [one.wallet] }));
  });
});

describe("an account that goes and comes by itself", () => {
  it.effect("is never shown as if it was there", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const seen = yield* watched;
      yield* pick("one");
      yield* one.yes;
      yield* one.locks;
      assert.deepStrictEqual(brief(seen.at(-1)!), ["Disconnected"]);
      assert.isNull(seen.at(-1)!.profile);
      yield* one.has([bob]);
      assert.deepInclude(seen.at(-1)!.connection, { _tag: "Connected", accounts: [bob] });
    }).pipe(page({ wallets: [one.wallet], profile: () => Effect.succeed({ name: "Alice" }) }));
  });

  it.effect("ends a press on a network, and leaves none for when it comes back", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      yield* pick("one");
      yield* one.yes;
      yield* move(8453);
      yield* one.locks;
      yield* one.has([alice]);
      assert.deepStrictEqual(brief(yield* state), ["Connected"]);
    }).pipe(page({ wallets: [one.wallet] }));
  });
});

describe("what waits in the wallet", () => {
  it.effect("is the payment or the message that a program asked for", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const seen = yield* watched;
      yield* pick("one");
      yield* one.yes;
      yield* Effect.forkScoped(Signer.signMessage("Hello"));
      yield* turn;
      assert.deepInclude(seen.at(-1)!.waiting, { wallet: "one", for: "Sign", shows: null });
      yield* one.yes;
      assert.isNull(seen.at(-1)!.waiting);
    }).pipe(page({ wallets: [one.wallet] }));
  });
});

describe("the list of wallets", () => {
  it.effect("is told as data, which a component can keep in its Model", () => {
    const one = wallet("one", { get: { site: "https://one.app" } });
    return Effect.gen(function* () {
      const now = yield* state;
      assert.deepStrictEqual(now.wallets, [
        { id: "one", name: "one", kind: "extension", get: { site: "https://one.app" } },
      ]);
      assert.deepStrictEqual(
        now.networks.map(({ id, isTest, symbol }) => [id, symbol, isTest]),
        [
          [1, "ETH", false],
          [8453, "ETH", false],
          [10, "ETH", false],
        ],
      );
      const wire = Schema.encodeUnknownSync(Schema.toCodecJson(State))(now);
      assert.deepStrictEqual(Schema.decodeUnknownSync(Schema.toCodecJson(State))(wire), now);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("has one wallet of each id: the first, which is the one that is asked", () => {
    const [first, second] = [wallet("one", { name: "First" }), wallet("one", { name: "Second" })];
    return Effect.gen(function* () {
      assert.deepStrictEqual(
        (yield* state).wallets.map(({ name }) => name),
        ["First"],
      );
      yield* pick("one");
      assert.deepStrictEqual([first.asked, second.asked], [["eth_requestAccounts"], []]);
    }).pipe(page({ wallets: [first.wallet, second.wallet] }));
  });

  it.effect("has a wallet that announces itself late", () =>
    Effect.gen(function* () {
      const list = yield* SubscriptionRef.make<ReadonlyArray<Wallets.Wallet>>([]);
      const wallets = Layer.succeed(Wallets.Wallets)({
        get: SubscriptionRef.get(list),
        changes: SubscriptionRef.changes(list),
      });
      yield* Effect.gen(function* () {
        const seen = yield* watched;
        yield* SubscriptionRef.set(list, [wallet("late").wallet]);
        yield* turn;
        assert.deepStrictEqual(
          seen.at(-1)!.wallets.map(({ id }) => id),
          ["late"],
        );
        assert.strictEqual(seen.at(-1)!.more, "none");
      }).pipe(page({ wallets }));
    }),
  );

  it.effect("loads the rest once, and again when that failed", () =>
    Effect.gen(function* () {
      const list = yield* SubscriptionRef.make<ReadonlyArray<Wallets.Wallet>>([]);
      const answers = [
        yield* Deferred.make<void, Wallets.Error>(),
        yield* Deferred.make<void, Wallets.Error>(),
      ];
      let asked = 0;
      const wallets = Layer.succeed(Wallets.Wallets)({
        get: SubscriptionRef.get(list),
        changes: SubscriptionRef.changes(list),
        more: Effect.suspend(() => Deferred.await(answers[asked++]!)),
      });
      yield* Effect.gen(function* () {
        const { loadMore } = yield* WalletUi.WalletUi;
        assert.strictEqual((yield* state).more, "available");
        yield* loadMore;
        yield* loadMore;
        assert.strictEqual((yield* state).more, "loading");
        yield* Deferred.die(answers[0]!, "offline");
        assert.strictEqual((yield* state).more, "failed");
        yield* loadMore;
        yield* SubscriptionRef.set(list, [wallet("more").wallet]);
        yield* Deferred.succeed(answers[1]!, undefined);
        const now = yield* state;
        assert.deepStrictEqual([now.more, now.wallets.length, asked], ["none", 1, 2]);
        yield* loadMore;
        assert.strictEqual((yield* state).more, "none");
        assert.strictEqual(asked, 2);
      }).pipe(page({ wallets }));
    }),
  );
});

describe("the name of an account", () => {
  it.effect("is looked for once for each account, and is none when that fails", () => {
    const one = wallet("one");
    const asked: Array<string> = [];
    return Effect.gen(function* () {
      const seen = yield* watched;
      yield* pick("one");
      yield* one.yes;
      assert.deepStrictEqual(seen.at(-1)!.profile, { address: alice, name: "Alice" });
      yield* one.has([bob]);
      assert.isNull(seen.at(-1)!.profile, "Alice is not the name of the other account");
      yield* one.has([alice]);
      assert.deepStrictEqual(seen.at(-1)!.profile, { address: alice, name: "Alice" });
      yield* one.has([bob]);
      assert.deepStrictEqual(asked, [alice, bob]);
    }).pipe(
      page({
        wallets: [one.wallet],
        profile: (address) => {
          asked.push(address);
          return address === alice ? Effect.succeed({ name: "Alice" }) : Effect.fail("no node");
        },
      }),
    );
  });

  it.effect("that comes late is that of its own account", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const answered = yield* Deferred.make<{ readonly name: string }>();
      yield* Effect.gen(function* () {
        yield* pick("one");
        yield* one.yes;
        yield* one.has([bob]);
        yield* Deferred.succeed(answered, { name: "Alice" });
        assert.deepStrictEqual((yield* state).profile, { address: bob });
        yield* one.has([alice]);
        assert.deepStrictEqual((yield* state).profile, { address: alice, name: "Alice" });
      }).pipe(
        page({
          wallets: [one.wallet],
          profile: (address) => (address === alice ? Deferred.await(answered) : Effect.succeed({})),
        }),
      );
    });
  });
});

describe("a balance", () => {
  const balance = Effect.fnUntraced(function* (chainId = 1) {
    const ui = yield* WalletUi.WalletUi;
    const seen: Array<bigint | null> = [];
    const scope = yield* Effect.forkScoped(
      Stream.runForEach(ui.balance(alice, chainId), ({ wei }) =>
        Effect.sync(() => void seen.push(wei)),
      ),
    );
    yield* turn;
    return { seen, fiber: scope };
  });

  it.effect("is read again every 15 seconds, once for all who show it", () => {
    let wei = 1n;
    const { asked, layer } = nodes(Effect.sync(() => wei));
    return Effect.gen(function* () {
      const [one, two] = [yield* balance(), yield* balance()];
      assert.deepStrictEqual([one.seen, two.seen, asked], [[1n], [1n], [1]]);
      yield* TestClock.adjust("14 seconds");
      yield* turn;
      assert.deepStrictEqual(asked, [1]);
      wei = 2n;
      yield* TestClock.adjust("1 second");
      yield* turn;
      assert.deepStrictEqual(
        [one.seen, two.seen, asked],
        [
          [1n, 2n],
          [1n, 2n],
          [1, 1],
        ],
      );
    }).pipe(page({ wallets: [], nodes: layer }));
  });

  it.effect("keeps the last one known when a node fails, and says when none is known", () => {
    let has: Effect.Effect<bigint, unknown> = Effect.fail("offline");
    const { layer } = nodes(Effect.suspend(() => has));
    return Effect.gen(function* () {
      const { seen } = yield* balance();
      assert.deepStrictEqual(seen, [null]);
      has = Effect.succeed(5n);
      yield* TestClock.adjust("15 seconds");
      yield* turn;
      has = Effect.fail("offline");
      yield* TestClock.adjust("15 seconds");
      yield* turn;
      assert.deepStrictEqual(seen, [null, 5n]);
    }).pipe(page({ wallets: [], nodes: layer }));
  });

  it.effect("starts from the last one known, and is not read with nobody to see it", () => {
    let has: Effect.Effect<bigint> = Effect.succeed(1n);
    const { asked, layer } = nodes(Effect.suspend(() => has));
    return Effect.gen(function* () {
      yield* Effect.scoped(balance());
      yield* TestClock.adjust("1 minute");
      yield* turn;
      assert.deepStrictEqual(asked, [1]);
      has = Effect.never;
      const again = yield* balance();
      assert.deepStrictEqual(again.seen, [1n], "before the node answers");
      yield* balance(8453);
      assert.deepStrictEqual(asked, [1, 1, 8453]);
    }).pipe(page({ wallets: [], nodes: layer }));
  });
});
