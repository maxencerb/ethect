import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { type Address, Connection, Signer, Wallets } from "../../src/index.ts";
import {
  alice,
  asked,
  bob,
  gives,
  refuses,
  wallet as scripted,
  wire,
} from "../signer/wallet/scripted.ts";
import { announcing, app, interrupted, listed, turn, watched } from "./app.ts";

const disconnected = { status: "disconnected" } as const;

const connectedTo = (wallet: string, account: Address.Address = alice) =>
  ({ status: "connected", wallet, accounts: [account], chainId: 1 }) as const;

/** What storage held: a connection to the wallet `id`. */
const stored = (id: string, account: Address.Address = alice): Connection.Reconnecting => ({
  ...connectedTo(id, account),
  status: "reconnecting",
});

/** A wallet that gives its account with no prompt: it is installed and permitted, or has a session. */
const ready = (account: Address.Address = alice) =>
  scripted({
    eth_accounts: gives([account]),
    eth_requestAccounts: gives([account]),
    eth_chainId: gives("0x1"),
  });

/** A wallet its user has not answered: it waits, and has no account to give without a prompt. */
const waiting = (answer: Effect.Effect<unknown, unknown> = Effect.never) =>
  scripted({
    eth_accounts: gives([]),
    eth_requestAccounts: () => answer,
    eth_chainId: gives("0x1"),
  });

/** The phone, whose user approves in its own app. It counts what it gave up, and what it ended. */
const phone = (provider = waiting()) => {
  const events: Array<string> = [];
  const wallet: Wallets.Wallet = {
    ...listed("phone", provider),
    cancel: Effect.sync(() => void events.push("cancel")),
    disconnect: Effect.sync(() => void events.push("disconnect")),
  };
  return { events, provider, wallet };
};

/** What the page wrote when it closed while the phone was asked. */
const closed = (before: Connection.State = disconnected) =>
  Effect.gen(function* () {
    if (before.status === "connected") {
      yield* Connection.connect(listed(before.wallet, ready(before.accounts[0])));
    }
    yield* Effect.forkChild(Connection.connect(phone().wallet));
    yield* turn;
    return Connection.fromJson(Connection.toJson(yield* Connection.get));
  }).pipe(app({ initial: before }));

describe("Connection.reconnect: the wallet that was being asked when the page closed", () => {
  it.effect("is connected with no prompt: its user approved meanwhile", () =>
    Effect.gen(function* () {
      const initial = yield* closed();
      assert.deepStrictEqual(initial, { status: "disconnected", asked: "phone" });
      const { events, provider, wallet } = phone(ready());
      yield* Effect.gen(function* () {
        const states = yield* watched;
        assert.deepStrictEqual(yield* Connection.reconnect, connectedTo("phone"));
        yield* turn;
        const connecting = { status: "connecting", wallet: "phone" } as const;
        assert.deepStrictEqual(states, [initial, connecting, connectedTo("phone")]);
        // the page may be loaded again before it answers
        assert.deepStrictEqual(Connection.fromJson(Connection.toJson(connecting)), initial);
      }).pipe(app({ initial }, Wallets.of([wallet])));
      assert.deepStrictEqual(asked(provider), ["eth_accounts", "eth_chainId"]);
      assert.deepStrictEqual(events, []);
    }),
  );

  it.effect("is asked again until its approval reaches the page, or time is over", () =>
    Effect.gen(function* () {
      const initial = yield* closed();
      let accounts: ReadonlyArray<string> = [];
      let providers = 0;
      const provider = scripted({
        eth_accounts: () => Effect.sync(() => accounts),
        eth_chainId: gives("0x1"),
      });
      const { events, wallet } = phone(provider);
      const once = {
        ...wallet,
        provider: Effect.tap(wallet.provider, () => Effect.sync(() => providers++)),
      };
      yield* Effect.gen(function* () {
        const opening = yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("900 millis");
        assert.strictEqual((yield* Connection.get).status, "connecting");
        accounts = [wire.alice];
        yield* TestClock.adjust("200 millis");
        assert.deepStrictEqual(yield* Fiber.join(opening), connectedTo("phone"));
        const { length } = asked(provider);
        yield* TestClock.adjust("10 seconds");
        assert.strictEqual(asked(provider).length, length);
        assert.deepStrictEqual([providers, events], [1, []]);
      }).pipe(app({ initial }, Wallets.of([once])));

      // nobody approved: it is asked no more
      const never = phone();
      yield* Effect.gen(function* () {
        const opening = yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("2 seconds");
        assert.deepStrictEqual(yield* Fiber.join(opening), disconnected);
        const { length } = asked(never.provider);
        yield* TestClock.adjust("10 seconds");
        assert.strictEqual(asked(never.provider).length, length);
      }).pipe(app({ initial }, Wallets.of([never.wallet])));
    }),
  );

  it.effect("takes the place of the wallet that was connected, which ends what it has open", () =>
    Effect.gen(function* () {
      const initial = yield* closed(connectedTo("before", bob));
      assert.deepStrictEqual(initial, { ...stored("before", bob), asked: "phone" });
      let ended = 0;
      const before = ready(bob);
      const sources = Wallets.of([
        { ...listed("before", before), disconnect: Effect.sync(() => void ended++) },
        phone(ready()).wallet,
      ]);
      yield* Effect.gen(function* () {
        const states = yield* watched;
        assert.deepStrictEqual(yield* Connection.reconnect, connectedTo("phone"));
        yield* turn;
        assert.deepStrictEqual(states, [
          initial,
          { status: "connecting", wallet: "phone", replaces: stored("before", bob) },
          connectedTo("phone"),
        ]);
        assert.strictEqual(ended, 1);
        assert.deepStrictEqual(asked(before), []);
      }).pipe(app({ initial }, sources));
    }),
  );

  it.effect("leaves its place when nobody approved: once, and it is not asked again", () =>
    Effect.gen(function* () {
      const nobody = [
        phone().wallet,
        phone(scripted({ eth_accounts: refuses(4100) })).wallet,
        phone(scripted({ eth_accounts: refuses(-32603) })).wallet,
        phone(scripted({ eth_accounts: () => Effect.never })).wallet,
        { ...phone().wallet, provider: Effect.die("a broken wallet") },
      ];
      for (const wallet of nobody) {
        for (const before of [disconnected, connectedTo("before", bob)]) {
          const initial = yield* closed(before);
          yield* Effect.gen(function* () {
            const states = yield* watched;
            const opening = yield* Effect.forkChild(Connection.reconnect);
            yield* TestClock.adjust("2 seconds");
            assert.deepStrictEqual(yield* Fiber.join(opening), before);
            yield* turn;
            const settled = before === disconnected ? [] : [stored("before", bob)];
            const replaces = settled.length === 0 ? {} : { replaces: settled[0] };
            assert.deepStrictEqual<ReadonlyArray<unknown>>(states, [
              initial,
              { status: "connecting", wallet: "phone", ...replaces },
              ...settled,
              before,
            ]);
          }).pipe(app({ initial }, Wallets.of([wallet, listed("before", ready(bob))])));
        }
      }
    }),
  );

  it.effect("is waited for as long as a remembered one, and is asked before a host", () =>
    Effect.gen(function* () {
      const initial = yield* closed();
      const late = yield* announcing;
      yield* Effect.gen(function* () {
        const opening = yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("1 second");
        assert.deepStrictEqual(yield* Connection.get, initial);
        yield* late.announce(phone(ready()).wallet);
        assert.deepStrictEqual(yield* Fiber.join(opening), connectedTo("phone"));
      }).pipe(app({ initial }, late.layer));

      const host = { ...listed("host", ready(bob)), host: true };
      const gone = yield* announcing;
      yield* gone.announce(host);
      yield* Effect.gen(function* () {
        const opening = yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("2 seconds");
        assert.deepStrictEqual(yield* Fiber.join(opening), {
          ...connectedTo("host", bob),
          host: true,
        });
      }).pipe(app({ initial }, gone.layer));
      yield* Connection.reconnect.pipe(
        Effect.tap((state) =>
          Effect.sync(() => assert.deepStrictEqual(state, connectedTo("phone"))),
        ),
        app({ initial }, Wallets.of([host, phone(ready()).wallet])),
      );
    }),
  );

  it.effect("is asked for its prompt at once when it is the wallet around the page", () =>
    Effect.gen(function* () {
      const initial = yield* closed();
      const { provider, wallet } = phone();
      yield* Effect.gen(function* () {
        yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        assert.deepStrictEqual(asked(provider), [
          "eth_accounts",
          "eth_accounts",
          "eth_requestAccounts",
        ]);
      }).pipe(app({ initial }, Wallets.of([{ ...wallet, host: true }])));
    }),
  );

  it.effect("ends what it opened when the user disconnects, also before it is asked", () =>
    Effect.gen(function* () {
      const initial = yield* closed(connectedTo("before", bob));
      const { events, wallet } = phone();
      yield* Connection.disconnect.pipe(app({ initial }, Wallets.of([wallet])));
      assert.deepStrictEqual(events, ["disconnect"]);
    }),
  );

  it.effect("does not undo what the user does meanwhile", () =>
    Effect.gen(function* () {
      const initial = yield* closed();
      const acts = [
        [Connection.connect(listed("picked", ready(bob))), connectedTo("picked", bob)],
        [Connection.disconnect, { status: "disconnected", left: "phone" }],
        [Connection.cancel, disconnected],
      ] as const;
      for (const [act, ends] of acts) {
        const answer = yield* Deferred.make<unknown>();
        const { events, wallet } = phone(
          scripted({ eth_accounts: () => Deferred.await(answer), eth_chainId: gives("0x1") }),
        );
        yield* Effect.gen(function* () {
          const opening = yield* Effect.forkChild(Connection.reconnect);
          yield* turn;
          yield* act;
          yield* Deferred.succeed(answer, [alice]);
          yield* Fiber.join(opening);
          yield* turn;
          assert.deepStrictEqual<unknown>(yield* Connection.get, ends);
          // it showed nothing to give up, and a wallet is only told that it was left by the user
          assert.deepStrictEqual(events, act === Connection.disconnect ? ["disconnect"] : []);
        }).pipe(app({ initial }, Wallets.of([wallet])));
      }

      // before the wallet is even there
      for (const [act, ends] of [
        [Connection.connect(listed("picked", ready(bob))), connectedTo("picked", bob)],
        [Connection.disconnect, disconnected],
      ] as const) {
        const late = yield* announcing;
        const { provider, wallet } = phone(ready());
        yield* Effect.gen(function* () {
          const opening = yield* Effect.forkChild(Connection.reconnect);
          yield* turn;
          yield* act;
          yield* late.announce(wallet);
          yield* TestClock.adjust("2 seconds");
          yield* Fiber.join(opening);
          assert.deepStrictEqual<unknown>(yield* Connection.get, ends);
          assert.deepStrictEqual(asked(provider), []);
        }).pipe(app({ initial }, late.layer));
      }
    }),
  );

  it.effect("is forgotten once its user refused, or the page gave it up", () =>
    Effect.gen(function* () {
      yield* Effect.exit(
        Connection.connect(phone(waiting(Effect.fail({ code: 4001, message: "No" }))).wallet),
      );
      assert.strictEqual(Connection.toJson(yield* Connection.get), '{"v":1}');
      yield* Effect.forkChild(Connection.connect(phone().wallet));
      yield* turn;
      assert.strictEqual(Connection.toJson(yield* Connection.get), '{"v":1,"asked":"phone"}');
      yield* Connection.cancel;
      assert.strictEqual(Connection.toJson(yield* Connection.get), '{"v":1}');
    }).pipe(app()),
  );
});

describe("Connection.cancel", () => {
  it.effect("gives up the wallet that is being asked, and brings back the state before", () =>
    Effect.gen(function* () {
      for (const before of [
        disconnected,
        { status: "disconnected", left: "phone" },
        connectedTo("before", bob),
      ] as const) {
        const { events, wallet } = phone();
        yield* Effect.gen(function* () {
          const states = yield* watched;
          if (before.status === "connected") {
            yield* Connection.connect(listed("before", ready(bob)));
          }
          const click = yield* Effect.forkChild(Connection.connect(wallet));
          yield* turn;
          assert.strictEqual((yield* Connection.get).status, "connecting");
          yield* Connection.cancel;
          yield* turn;
          // no failure: nobody refused
          assert.isTrue(interrupted(click));
          assert.deepStrictEqual(yield* Connection.get, before);
          assert.deepStrictEqual(states.at(-1), before);
          // its code goes, and its session would stay
          assert.deepStrictEqual(events, ["cancel"]);
        }).pipe(app({ initial: before }));
      }
    }),
  );

  it.effect("does nothing when no wallet is asked", () =>
    Effect.gen(function* () {
      const { events, wallet } = phone(ready());
      yield* Effect.gen(function* () {
        const states = yield* watched;
        yield* Connection.cancel;
        yield* Connection.connect(wallet);
        yield* Connection.cancel;
        yield* turn;
        assert.deepStrictEqual(states.at(-1), connectedTo("phone"));
        assert.deepStrictEqual(events, []);
      }).pipe(app());
      // and it is nothing the user did: a host that comes late is connected
      const source = yield* announcing;
      yield* Effect.gen(function* () {
        yield* Connection.reconnect;
        yield* Connection.cancel;
        yield* source.announce({ ...listed("host", ready()), host: true });
        yield* turn;
        assert.strictEqual((yield* Connection.get).status, "connected");
      }).pipe(app(undefined, source.layer));
    }),
  );

  it.effect("gives up a host that prompts, and the page asks it no more", () =>
    Effect.gen(function* () {
      const provider = waiting();
      const host = { ...listed("host", provider), host: true };
      yield* Effect.gen(function* () {
        const opening = yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        assert.include(asked(provider), "eth_requestAccounts");
        yield* Connection.cancel;
        assert.deepStrictEqual(yield* Fiber.join(opening), disconnected);
        const { length } = asked(provider);
        assert.deepStrictEqual(yield* Connection.reconnect, disconnected);
        assert.strictEqual(asked(provider).length, length);
      }).pipe(app(undefined, Wallets.of([host])));
    }),
  );
});

describe("Signer.connected, while a wallet is being asked", () => {
  it.effect("says so, and signs with no other", () =>
    Effect.gen(function* () {
      const before = ready();
      yield* Connection.connect(listed("before", before));
      yield* Effect.forkChild(Connection.connect(phone().wallet));
      yield* turn;
      const error = yield* Effect.flip(Signer.signMessage("hello"));
      assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "Disconnected");
      assert.strictEqual(error.message, "A wallet is being asked to connect");
      const none = yield* Effect.flip(Connection.session);
      assert.strictEqual(none.message, "A wallet is being asked to connect");
      assert.notInclude(asked(before), "personal_sign");
      const shown = yield* Connection.changes.pipe(Stream.take(1), Stream.runCollect);
      assert.deepStrictEqual<ReadonlyArray<unknown>>(shown, [
        { status: "connecting", wallet: "phone", replaces: connectedTo("before") },
      ]);
    }).pipe(
      Effect.provide(
        Signer.connected().pipe(
          Layer.provideMerge(Connection.layer()),
          Layer.provideMerge(Wallets.of([])),
        ),
      ),
    ),
  );
});
