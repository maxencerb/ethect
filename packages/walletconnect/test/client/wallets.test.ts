import { assert, describe, it } from "@effect/vitest";
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Option, Queue, Result, Stream } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import type * as Address from "@ethect/core/Address";
import * as Connection from "@ethect/core/Connection";
import * as Eip1193 from "@ethect/core/Eip1193";
import * as Signer from "@ethect/core/Signer";
import * as Wallets from "@ethect/core/Wallets";
import { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import { chains, metadata, optimism, store } from "../harness/app.ts";
import { memory, type Rejection, requested } from "../harness/ask.ts";
import { alice, approving, bob, scan } from "../harness/wallet.ts";

/** A page with a connection, and WalletConnect as its only wallet. */
const page = (
  relay: Relay.Relay["Service"],
  kept: KeyValueStore.KeyValueStore,
  initial: Connection.State = { _tag: "Disconnected" },
) =>
  Connection.layer({ initial }).pipe(
    Layer.provideMerge(WalletConnect.wallets),
    Layer.provideMerge(WalletConnect.onRelay({ metadata, chains })),
    Layer.provide(Layer.succeed(Relay.Relay)(relay)),
    Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore)(kept)),
  );

/** What a button does: it connects the one wallet of the list. */
const connect = Effect.flatMap(Wallets.get, ([wallet]) => Connection.connect(wallet!));

/** A wallet of the browser, beside it. */
const other: Wallets.Wallet = {
  id: "other",
  name: "Other",
  provider: Effect.succeed({
    request: ({ method }: { readonly method: string }) =>
      Promise.resolve(method === "eth_chainId" ? "0x1" : [bob]),
    on: () => {},
    removeListener: () => {},
  } as Eip1193.Provider),
};

/** The code that is shown, once there is one. */
const code = WalletConnect.code.pipe(
  Stream.filter(Option.isSome),
  Stream.runHead,
  Effect.map((shown) => Option.getOrThrow(shown).value),
);

const state = (wanted: (state: Connection.State) => boolean) =>
  Connection.changes.pipe(Stream.filter(wanted), Stream.runHead, Effect.map(Option.getOrThrow));

describe("WalletConnect as a wallet of the list", () => {
  it.effect("shows its code while it connects, and is a wallet like the others", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        const [entry] = yield* Wallets.get;
        assert.deepInclude(entry, { id: "walletConnect", name: "WalletConnect", kind: "any" });
        const connecting = yield* Effect.forkChild(connect);
        const { uri } = yield* code;
        const phone = yield* (yield* scan(relay, uri)).approve({
          namespaces: approving([8453, 1], [alice, bob]),
        });
        const connected = yield* Fiber.join(connecting);
        assert.deepStrictEqual(connected, {
          _tag: "Connected",
          wallet: WalletConnect.id,
          accounts: [alice.toLowerCase() as Address.Address, bob.toLowerCase() as Address.Address],
          chainId: 1,
        });

        yield* phone.event("chainChanged", 8453, "eip155:8453");
        const moved = yield* state((now) => now._tag === "Connected" && now.chainId === 8453);
        assert.strictEqual(moved._tag, "Connected");

        yield* Effect.forkChild(phone.ask("wc_sessionDelete", { code: 6000, message: "" }));
        yield* state(({ _tag }) => _tag === "Disconnected");
      }).pipe(Effect.provide(page(relay, yield* store)));
    }),
  );

  it.effect("is connected again after a reload, and ends its session when it is disconnected", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const phone = yield* Effect.gen(function* () {
        const connecting = yield* Effect.forkChild(connect);
        const { uri } = yield* code;
        const phone = yield* (yield* scan(relay, uri)).approve({ namespaces: approving([1]) });
        yield* Fiber.join(connecting);
        return phone;
      }).pipe(Effect.provide(page(relay, kept)));

      yield* Effect.gen(function* () {
        // no code is shown: the session is the one of the last visit
        const connected = yield* Connection.reconnect;
        assert.deepStrictEqual(connected, {
          _tag: "Connected",
          wallet: WalletConnect.id,
          accounts: [alice.toLowerCase() as Address.Address],
          chainId: 1,
        });
        yield* Connection.disconnect;
        assert.deepStrictEqual(yield* WalletConnect.sessions, []);
        assert.strictEqual((yield* Queue.take(phone.inbox)).method, "wc_sessionDelete");
      }).pipe(
        Effect.provide(
          page(relay, kept, {
            _tag: "Reconnecting",
            wallet: WalletConnect.id,
            accounts: [alice.toLowerCase() as Address.Address],
            chainId: 1,
          }),
        ),
      );
    }),
  );

  it.effect("shows a code again once its session hears nothing: the relay is another one", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const approved = Effect.gen(function* () {
        const connecting = yield* Effect.forkChild(connect);
        const { uri } = yield* code;
        yield* (yield* scan(relay, uri)).approve({ namespaces: approving([1], [bob]) });
        return yield* Fiber.join(connecting);
      });
      const first = yield* approved.pipe(Effect.provide(page(relay, kept)));
      yield* TestClock.adjust("1 hour");
      const moved = { ...relay, id: Effect.succeed("another") };
      yield* Effect.gen(function* () {
        // connected, it would fail each signature, and give the same session to who connects again
        assert.deepStrictEqual(yield* Connection.reconnect, { _tag: "Disconnected" });
        const [before] = yield* WalletConnect.sessions;
        assert.deepStrictEqual(yield* approved, first);
        const [now, other] = yield* WalletConnect.sessions;
        assert.notStrictEqual(now?.topic, before?.topic);
        // it is there still for a program that gives the relay its identity back
        assert.strictEqual(other?.topic, before?.topic);
        yield* Connection.disconnect;
        assert.deepStrictEqual(yield* WalletConnect.sessions, []);
      }).pipe(
        Effect.provide(
          page(moved, kept, {
            _tag: "Reconnecting",
            wallet: WalletConnect.id,
            accounts: first.accounts,
            chainId: 1,
          }),
        ),
      );
    }),
  );

  it.effect(
    "is as it was before when the person closes the code: `connect` is interrupted, and nothing fails",
    () =>
      Effect.gen(function* () {
        const relay = yield* memory;
        yield* Effect.gen(function* () {
          const before = yield* Connection.connect(other);
          const states = yield* Queue.unbounded<Connection.State>();
          yield* Effect.forkScoped(
            Stream.runForEach(Connection.changes, (state) => Queue.offer(states, state)),
          );
          assert.deepStrictEqual(yield* Queue.take(states), before);

          const closing = yield* Effect.forkChild(connect);
          assert.strictEqual((yield* Queue.take(states))._tag, "Connecting");
          yield* (yield* code).cancel;
          const exit = yield* Fiber.await(closing);
          assert(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
          assert.deepStrictEqual(yield* Queue.take(states), before);

          // the next click shows another code
          const again = yield* Effect.forkChild(connect);
          yield* (yield* scan(relay, (yield* code).uri)).approve({ namespaces: approving([1]) });
          assert.strictEqual((yield* Fiber.join(again)).wallet, "walletConnect");
        }).pipe(Effect.provide(page(relay, yield* store)));
      }),
  );

  it.effect("fails with `SignerRejected` when the person refuses on the phone", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        const refusing = yield* Effect.forkChild(Effect.flip(connect));
        const proposal = yield* scan(relay, (yield* code).uri);
        yield* proposal.reject({ code: 5000, message: "User rejected." });
        assert.strictEqual((yield* Fiber.join(refusing))._tag, "SignerRejected");
        assert.strictEqual((yield* Connection.get)._tag, "Disconnected");
      }).pipe(Effect.provide(page(relay, yield* store)));
    }),
  );

  it.effect(
    "gives up its code when the app disconnects, and shows a new one at the next click",
    () =>
      Effect.gen(function* () {
        const relay = yield* memory;
        yield* Effect.gen(function* () {
          const [entry] = yield* Wallets.get;
          const provider = yield* entry!.provider;
          const accounts = { method: "eth_requestAccounts" };
          const asking = yield* Effect.forkChild(requested(provider, accounts));
          // a script of the page, which is no program of Effect
          const script = yield* Deferred.make<unknown, Rejection>();
          queueMicrotask(() => {
            provider
              .request(accounts)
              .catch((error) => Deferred.doneUnsafe(script, Exit.fail(error)));
          });
          yield* Effect.forkChild(connect);
          yield* state(({ _tag }) => _tag === "Connecting");
          const { uri } = yield* code;

          yield* Connection.disconnect;
          const shown = yield* Stream.runHead(WalletConnect.code);
          assert.isTrue(Option.isNone(Option.getOrThrow(shown)));
          const asked = yield* Fiber.await(asking);
          assert(Exit.isFailure(asked) && Cause.hasInterruptsOnly(asked.cause));
          assert.deepInclude(yield* Effect.flip(Deferred.await(script)), {
            code: 4001,
            message: "The code was closed before a wallet approved",
          });

          // a phone that scans it late finds a proposal, and nobody who reads its answer
          yield* (yield* scan(relay, uri)).halfway;
          const again = yield* Effect.forkChild(connect);
          const next = yield* code;
          assert.notStrictEqual(next.uri, uri);
          yield* (yield* scan(relay, next.uri)).approve({ namespaces: approving([1]) });
          assert.strictEqual((yield* Fiber.join(again))._tag, "Connected");
          assert.strictEqual((yield* WalletConnect.sessions).length, 1);
        }).pipe(Effect.provide(page(relay, yield* store)));
      }),
  );

  it.effect("interrupts what waits for the code, and nothing that had its accounts before", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        const connecting = yield* Effect.forkChild(connect);
        const phone = yield* (yield* scan(relay, (yield* code).uri)).approve({
          namespaces: approving([1]),
        });
        yield* Fiber.join(connecting);
        const [entry] = yield* Wallets.get;
        const provider = yield* entry!.provider;
        const given = yield* Deferred.make<unknown>();
        const working = yield* Effect.forkChild(
          requested(provider, { method: "eth_requestAccounts" }).pipe(
            Effect.flatMap((accounts) => Deferred.succeed(given, accounts)),
            Effect.andThen(Effect.never),
          ),
        );
        assert.deepStrictEqual(yield* Deferred.await(given), [alice]);

        yield* Effect.forkChild(phone.ask("wc_sessionDelete", { code: 6000, message: "" }));
        yield* state(({ _tag }) => _tag === "Disconnected");
        const closing = yield* Effect.forkChild(connect);
        yield* (yield* code).cancel;
        assert.isTrue(Exit.isFailure(yield* Fiber.await(closing)));
        assert.isUndefined(working.pollUnsafe());
      }).pipe(Effect.provide(page(relay, yield* store)));
    }),
  );

  it.effect("gives up its code when another wallet is picked, and keeps its sessions", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        yield* Effect.forkChild(Effect.exit(connect));
        yield* code;
        yield* Connection.connect(other);
        yield* WalletConnect.code.pipe(Stream.filter(Option.isNone), Stream.runHead);

        const connecting = yield* Effect.forkChild(connect);
        const { uri } = yield* code;
        yield* (yield* scan(relay, uri)).approve({ namespaces: approving([1]) });
        yield* Fiber.join(connecting);
        const [wallet] = yield* Wallets.get;
        yield* wallet!.cancel!;
        assert.strictEqual((yield* WalletConnect.sessions).length, 1);
      }).pipe(Effect.provide(page(relay, yield* store)));
    }),
  );

  it.effect("has the name and the icon of the phone's wallet while there is a session", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const kept = yield* store;
      const icon = "https://wallet.example.com/icon.png";
      const faces = (list: ReadonlyArray<Wallets.Wallet>) =>
        list.map(({ icon, id, name }) => ({ id, name, icon }));
      const usual = yield* Effect.gen(function* () {
        const lists = yield* Queue.unbounded<ReadonlyArray<Wallets.Wallet>>();
        yield* Effect.forkScoped(
          Stream.runForEach(Wallets.changes, (list) => Queue.offer(lists, list)),
        );
        const [usual] = faces(yield* Queue.take(lists));
        assert.deepInclude(usual, { id: "walletConnect", name: "WalletConnect" });
        assert.match(usual!.icon!, /^data:image\/svg\+xml,/);
        const states = yield* Queue.unbounded<Connection.State>();
        yield* Effect.forkScoped(
          Stream.runForEach(Connection.changes, (state) => Queue.offer(states, state)),
        );
        assert.strictEqual((yield* Queue.take(states))._tag, "Disconnected");

        const connecting = yield* Effect.forkChild(connect);
        const phone = yield* (yield* scan(relay, (yield* code).uri)).approve({
          namespaces: approving([1, 8453]),
        });
        const connected = yield* Fiber.join(connecting);
        assert.strictEqual(connected.wallet, "walletConnect");
        assert.deepStrictEqual(faces(yield* Queue.take(lists)), [
          { id: "walletConnect", name: "Test wallet", icon },
        ]);
        // the connection hears of nothing but its wallet: a new entry of the list is no event of it
        yield* phone.event("chainChanged", 8453, "eip155:8453");
        yield* state((now) => now._tag === "Connected" && now.chainId === 8453);
        const seen = yield* Queue.takeAll(states);
        assert.deepStrictEqual(
          seen.map(({ _tag }) => _tag),
          ["Connecting", "Connected", "Connected"],
        );
        assert.strictEqual(yield* Queue.size(lists), 0);
        return usual;
      }).pipe(Effect.scoped, Effect.provide(page(relay, kept)));

      // it is there as soon as the page opens again, and gone with the session
      yield* Effect.gen(function* () {
        const [entry] = yield* Wallets.get;
        assert.deepInclude(entry, { id: "walletConnect", name: "Test wallet", icon });
        yield* entry!.disconnect!;
        const named = yield* Wallets.changes.pipe(
          Stream.filter(([entry]) => entry?.name === "WalletConnect"),
          Stream.runHead,
        );
        assert.deepStrictEqual(faces(Option.getOrThrow(named)), [usual]);
      }).pipe(Effect.provide(page(relay, kept)));
    }),
  );

  it.effect(
    "keeps its own name and icon for a wallet that says no name, and shows no unsafe icon",
    () =>
      Effect.gen(function* () {
        const relay = yield* memory;
        yield* Effect.gen(function* () {
          const [usual] = yield* Wallets.get;
          for (const [said, name, icon] of [
            [{ name: " ", icons: [] }, "WalletConnect", usual!.icon],
            [{ name: "One", icons: ["javascript:alert(1)", "icon.png"] }, "One", undefined],
            [
              { name: "Two", icons: ["", "http://a.example/1.png", "https://a.example/2.png"] },
              "Two",
              "https://a.example/2.png",
            ],
          ] as const) {
            const connecting = yield* Effect.forkChild(connect);
            yield* (yield* scan(relay, (yield* code).uri)).approve({
              namespaces: approving([1]),
              controller: { publicKey: "", metadata: said },
            });
            yield* Fiber.join(connecting);
            const [entry] = yield* Wallets.get;
            assert.strictEqual(entry?.name, name);
            assert.strictEqual(entry?.icon, icon);
            yield* Connection.disconnect;
          }
        }).pipe(Effect.provide(page(relay, yield* store)));
      }),
  );

  for (const [redirect, link] of [
    [{ universal: "https://phone.example", native: "phone://" }, "https://phone.example/wc?"],
    [{ universal: "javascript:alert(1)//", native: "data://text/html,1" }, undefined],
  ] as const) {
    it.effect(`shows its code, then ${link ?? "no link"} while a request waits`, () =>
      Effect.gen(function* () {
        const relay = yield* memory;
        yield* Effect.gen(function* () {
          const [entry] = yield* Wallets.get;
          const all = yield* Queue.unbounded<Wallets.Shown | undefined>();
          yield* Effect.forkScoped(
            Stream.runForEach(entry!.shows!, (now) => Queue.offer(all, Option.getOrUndefined(now))),
            { startImmediately: true },
          );
          assert.isUndefined(yield* Queue.take(all));
          const connecting = yield* Effect.forkChild(connect);
          const drawn = yield* Queue.take(all);
          assert(drawn?._tag === "Code");
          // any wallet may scan it: there is no app to open
          assert.notProperty(drawn, "link");
          const phone = yield* (yield* scan(relay, drawn.uri)).approve({
            namespaces: approving([1]),
            controller: { publicKey: "", metadata: { name: "Phone", icons: [], redirect } },
          });
          yield* Fiber.join(connecting);
          assert.isUndefined(yield* Queue.take(all));

          const provider = yield* entry!.provider;
          const signing = yield* Effect.forkChild(
            requested(provider, { method: "personal_sign", params: ["0x00", alice] }),
          );
          const request = yield* Queue.take(phone.inbox);
          if (link !== undefined) {
            assert.deepStrictEqual(yield* Queue.take(all), {
              _tag: "App",
              link: `${link}requestId=${request.id}&sessionTopic=${phone.topic}`,
            });
          }
          yield* phone.answer(request, Result.succeed("0x12"));
          assert.strictEqual(yield* Effect.orDie(Fiber.join(signing)), "0x12");
          if (link !== undefined) assert.isUndefined(yield* Queue.take(all));
          assert.strictEqual(yield* Queue.size(all), 0);
        }).pipe(Effect.scoped, Effect.provide(page(relay, yield* store)));
      }),
    );
  }

  it.effect("with two sessions, has the name of the one it uses, and then of the other", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        const named = (name: string) =>
          Wallets.changes.pipe(
            Stream.filter(([entry]) => entry?.name === name),
            Stream.runHead,
          );
        const connecting = yield* Effect.forkChild(connect);
        const saying = (name: string) => ({
          namespaces: approving([1]),
          controller: { publicKey: "", metadata: { name, icons: [] } },
        });
        const first = yield* (yield* scan(relay, (yield* code).uri)).approve(saying("First"));
        yield* Fiber.join(connecting);
        yield* named("First");

        // the app connects a second phone by itself, later
        yield* TestClock.adjust("1 second");
        const { approval, uri } = yield* WalletConnect.connect();
        yield* (yield* scan(relay, uri)).approve(saying("Second"));
        yield* approval;
        assert.deepStrictEqual(
          (yield* WalletConnect.sessions).map(({ peer }) => peer.name),
          ["Second", "First"],
        );
        const [entry] = yield* Wallets.get;
        assert.strictEqual(entry?.name, "First");

        yield* Effect.forkChild(first.ask("wc_sessionDelete", { code: 6000, message: "" }));
        yield* state(({ _tag }) => _tag === "Disconnected");
        yield* named("Second");
      }).pipe(Effect.provide(page(relay, yield* store)));
    }),
  );

  it.effect("says why it failed, through the connection and through a signer", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const away = { yes: false };
      const unreachable = new Relay.Error({ reason: { _tag: "Unreachable" }, message: "Away" });
      const flaky: Relay.Relay["Service"] = {
        ...relay,
        publish: (message) => (away.yes ? Effect.fail(unreachable) : relay.publish(message)),
      };
      yield* Effect.gen(function* () {
        away.yes = true;
        const offline = yield* Effect.flip(connect);
        assert(offline._tag === "SignerError");
        assert.strictEqual(Option.getOrThrow(WalletConnect.reasonOf(offline))._tag, "Unreachable");
        assert.include(offline.message, "Away");
        away.yes = false;

        const waiting = yield* Effect.forkChild(Effect.flip(connect));
        yield* code;
        yield* TestClock.adjust("305 seconds");
        const nobody = yield* Fiber.join(waiting);
        assert(nobody._tag === "SignerError");
        assert.strictEqual(Option.getOrThrow(WalletConnect.reasonOf(nobody))._tag, "NoAnswer");

        const connecting = yield* Effect.forkChild(connect);
        const phone = yield* (yield* scan(relay, (yield* code).uri)).approve({
          namespaces: approving([1, 8453]),
        });
        yield* Fiber.join(connecting);
        // the words a person reads are those of the session, whoever asked for the switch
        const chain = yield* Effect.flip(Connection.switchChain(optimism));
        assert(chain._tag === "SignerError");
        assert.include(chain.message, "Connect again with this chain");
        assert.isTrue(Option.isNone(WalletConnect.reasonOf(chain)));
        const [session] = yield* WalletConnect.sessions;
        const signing = yield* Effect.forkChild(
          Effect.flip(Signer.signMessage("Hello").pipe(Effect.provide(session!.signer))),
        );
        yield* phone.next;
        yield* TestClock.adjust("905 seconds");
        const late = yield* Fiber.join(signing);
        assert(late._tag === "SignerError");
        assert.strictEqual(Option.getOrThrow(WalletConnect.reasonOf(late))._tag, "NoAnswer");
        assert.include(late.message, "The wallet may have it: look in it first");
      }).pipe(Effect.provide(page(flaky, yield* store)));
    }),
  );

  it.effect("tells the phone when the program that signs gives up", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        const connecting = yield* Effect.forkChild(connect);
        const phone = yield* (yield* scan(relay, (yield* code).uri)).approve({
          namespaces: approving([1]),
        });
        yield* Fiber.join(connecting);
        const [entry] = yield* Wallets.get;
        const provider = yield* entry!.provider;
        yield* requested(provider, { method: "personal_sign", params: ["0x00", alice] }).pipe(
          Effect.provideService(Eip1193.Deadline, 60_000),
          Effect.exit,
          Effect.forkChild,
        );
        assert.strictEqual((yield* phone.next).expiryTimestamp, 60);
      }).pipe(Effect.provide(page(relay, yield* store)));
    }),
  );

  it.effect("a signature that waits on the phone holds no other chain back", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        const connecting = yield* Effect.forkChild(connect);
        const phone = yield* (yield* scan(relay, (yield* code).uri)).approve({
          namespaces: approving([1, 8453]),
        });
        yield* Fiber.join(connecting);
        const { provider } = yield* Connection.session;
        const signer = yield* Layer.build(Signer.wallet(provider));
        const permit = (chainId: number) =>
          Signer.signTypedData({
            domain: { chainId },
            types: { Permit: [{ name: "value", type: "uint256" }] },
            primaryType: "Permit",
            message: { value: 1n },
          }).pipe(Effect.provide(signer));
        const first = yield* Effect.forkChild(permit(1));
        const one = yield* phone.next;
        yield* Fiber.interrupt(first);
        // Its prompt is still on the phone, for chain 1.
        yield* Connection.switchChain(8453);
        const second = yield* Effect.forkChild(permit(8453));
        const other = yield* phone.next;
        assert.deepStrictEqual(
          [one, other].map(({ chainId }) => chainId),
          ["eip155:1", "eip155:8453"],
        );
        yield* Fiber.interrupt(second);
      }).pipe(Effect.scoped, Effect.provide(page(relay, yield* store)));
    }),
  );

  it.effect(
    "asks on the chain the app was told when the wallet moves while the store is read",
    () =>
      Effect.gen(function* () {
        const relay = yield* memory;
        const kept = yield* store;
        let gate: Deferred.Deferred<void> | undefined;
        const slow = {
          ...kept,
          keys: Effect.suspend(() =>
            gate === undefined ? kept.keys : Effect.andThen(Deferred.await(gate), kept.keys),
          ),
        };
        yield* Effect.gen(function* () {
          const connecting = yield* Effect.forkChild(connect);
          const phone = yield* (yield* scan(relay, (yield* code).uri)).approve({
            namespaces: approving([1, 8453]),
          });
          yield* Fiber.join(connecting);
          const [entry] = yield* Wallets.get;
          const provider = yield* entry!.provider;
          assert.strictEqual(
            yield* Effect.orDie(requested(provider, { method: "eth_chainId" })),
            "0x1",
          );
          gate = yield* Deferred.make<void>();
          yield* Effect.forkChild(
            Effect.exit(
              requested(provider, {
                method: "eth_sendTransaction",
                params: [{ from: alice, to: bob }],
              }),
            ),
            { startImmediately: true },
          );
          yield* phone.event("chainChanged", 8453, "eip155:8453");
          yield* Effect.repeat(Effect.yieldNow, { times: 100 });
          yield* Deferred.succeed(gate, undefined);
          assert.strictEqual((yield* phone.next).chainId, "eip155:1");
        }).pipe(Effect.provide(page(relay, slow)));
      }),
  );

  it.effect("tells the wallet that approved while the app was giving up", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        yield* Effect.forkChild(connect);
        const phone = yield* (yield* scan(relay, (yield* code).uri)).approve({
          namespaces: approving([1]),
        });
        yield* phone.settled;
        yield* Connection.disconnect;
        assert.strictEqual((yield* Queue.take(phone.inbox)).method, "wc_sessionDelete");
        assert.deepStrictEqual(yield* WalletConnect.sessions, []);
        assert.strictEqual((yield* Connection.get)._tag, "Disconnected");
      }).pipe(Effect.provide(page(relay, yield* store)));
    }),
  );

  it.effect("has no account before it is connected, and says how to have one", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        const [entry] = yield* Wallets.get;
        const provider = yield* entry!.provider;
        const ask = (method: string) => requested(provider, { method });
        assert.deepStrictEqual(yield* Effect.orDie(ask("eth_accounts")), []);
        assert.strictEqual(yield* Effect.orDie(ask("eth_chainId")), "0x1");
        const error = yield* Effect.flip(ask("personal_sign"));
        assert.strictEqual(error.code, 4900);
        assert.include(error.message, "eth_requestAccounts shows a code");
        // two who ask at once wait for one wallet, and see one code
        const both = yield* Effect.forkChild(
          Effect.all([ask("eth_requestAccounts"), ask("eth_requestAccounts")], {
            concurrency: "unbounded",
          }),
        );
        const proposal = yield* scan(relay, (yield* code).uri);
        yield* proposal.approve({ namespaces: approving([1]) });
        assert.deepStrictEqual(yield* Effect.orDie(Fiber.join(both)), [[alice], [alice]]);
        assert.strictEqual((yield* WalletConnect.sessions).length, 1);
      }).pipe(Effect.provide(page(relay, yield* store)));
    }),
  );
});

describe("a list over a service that a program wrote itself", () => {
  /** A session made of nothing but its interface, with what it was asked. */
  const written = (answer: (method: string) => Promise<unknown>): WalletConnect.Session => {
    const provider = {
      request: ({ method }: { readonly method: string }) => answer(method),
      on: () => {},
      removeListener: () => {},
    } as Eip1193.Provider;
    return {
      ...provider,
      topic: "ab",
      peer: { ...metadata, name: "Written" },
      get: Effect.die("not asked here"),
      signer: Signer.wallet(provider),
      disconnect: Effect.void,
    };
  };

  it.effect("asks its sessions, and gives what they answer and what they reject with", () =>
    Effect.gen(function* () {
      const refusal: Rejection = { code: 4001, message: "no" };
      const session = written((method) =>
        method === "personal_sign" ? Promise.reject(refusal) : Promise.resolve([alice]),
      );
      const service: WalletConnect.WalletConnect["Service"] = {
        chains,
        connect: () => Effect.die("no code is asked for"),
        sessions: Effect.succeed([session]),
        changes: Stream.succeed([session]),
        code: Stream.succeed(Option.none()),
        codes: Stream.succeed([]),
        picked: Effect.succeed([]),
      };
      yield* Effect.gen(function* () {
        const [entry] = yield* Wallets.get;
        const provider = yield* entry!.provider;
        assert.deepStrictEqual(
          yield* Effect.orDie(requested(provider, { method: "eth_accounts" })),
          [alice],
        );
        assert.deepInclude(
          yield* Effect.flip(requested(provider, { method: "personal_sign" })),
          refusal,
        );
        // there is no link to a request that this package did not make
        assert.isTrue(Option.isNone(Option.getOrThrow(yield* Stream.runHead(entry!.shows!))));
      }).pipe(
        Effect.provide(
          WalletConnect.wallets.pipe(
            Layer.provide(Layer.succeed(WalletConnect.WalletConnect)(service)),
          ),
        ),
      );
    }),
  );
});

describe("link", () => {
  it("opens a wallet on a code", () => {
    const uri = "wc:ab@2?symKey=cd";
    const written = "wc?uri=wc%3Aab%402%3FsymKey%3Dcd";
    assert.strictEqual(
      WalletConnect.link("https://wallet.example", uri),
      `https://wallet.example/${written}`,
    );
    assert.strictEqual(
      WalletConnect.link("https://wallet.example/", uri),
      `https://wallet.example/${written}`,
    );
    assert.strictEqual(WalletConnect.link("wallet://", uri), `wallet://${written}`);
  });
});
