import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Option, Queue, Stream } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import type * as Address from "@ethect/core/Address";
import * as Connection from "@ethect/core/Connection";
import * as Wallets from "@ethect/core/Wallets";
import { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import { chains, metadata, store } from "../harness/app.ts";
import { memory, requested } from "../harness/ask.ts";
import { alice, approving, bob, scan } from "../harness/wallet.ts";

/** A page with a connection, and WalletConnect as its only wallet. */
const page = (
  relay: Relay.Relay["Service"],
  kept: KeyValueStore.KeyValueStore,
  initial: Connection.State = { status: "disconnected" },
) =>
  Connection.layer({ initial }).pipe(
    Layer.provideMerge(WalletConnect.wallets({ chains })),
    Layer.provideMerge(WalletConnect.onRelay({ metadata })),
    Layer.provide(Layer.succeed(Relay.Relay)(relay)),
    Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore)(kept)),
  );

/** What a button does: it connects the one wallet of the list. */
const connect = Effect.flatMap(Wallets.get, ([wallet]) => Connection.connect(wallet!));

/** The code that is shown, once there is one. */
const code = WalletConnect.pairing.pipe(
  Stream.filter((code) => code !== undefined),
  Stream.runHead,
  Effect.map(Option.getOrThrow),
);

const state = (wanted: (state: Connection.State) => boolean) =>
  Connection.changes.pipe(Stream.filter(wanted), Stream.runHead, Effect.map(Option.getOrThrow));

describe("WalletConnect as a wallet of the list", () => {
  it.effect("shows its code while it connects, and is a wallet like the others", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        const [entry] = yield* Wallets.get;
        assert.deepInclude(entry, { id: "walletConnect", name: "WalletConnect" });
        const connecting = yield* Effect.forkChild(connect);
        const { uri } = yield* code;
        const phone = yield* (yield* scan(relay, uri)).approve({
          namespaces: approving([8453, 1], [alice, bob]),
        });
        const connected = yield* Fiber.join(connecting);
        assert.deepStrictEqual(connected, {
          status: "connected",
          wallet: "walletConnect",
          accounts: [alice.toLowerCase() as Address.Address, bob.toLowerCase() as Address.Address],
          chainId: 1,
        });

        yield* phone.event("chainChanged", 8453, "eip155:8453");
        const moved = yield* state((now) => now.status === "connected" && now.chainId === 8453);
        assert.strictEqual(moved.status, "connected");

        yield* Effect.forkChild(phone.ask("wc_sessionDelete", { code: 6000, message: "" }));
        yield* state(({ status }) => status === "disconnected");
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
          status: "connected",
          wallet: "walletConnect",
          accounts: [alice.toLowerCase() as Address.Address],
          chainId: 1,
        });
        yield* Connection.disconnect;
        assert.deepStrictEqual(yield* WalletConnect.sessions, []);
        assert.strictEqual((yield* Queue.take(phone.inbox)).method, "wc_sessionDelete");
      }).pipe(
        Effect.provide(
          page(relay, kept, {
            status: "reconnecting",
            wallet: "walletConnect",
            accounts: [alice.toLowerCase() as Address.Address],
            chainId: 1,
          }),
        ),
      );
    }),
  );

  it.effect(
    "fails with `SignerRejected` when the person closes the code, or refuses on the phone",
    () =>
      Effect.gen(function* () {
        const relay = yield* memory;
        yield* Effect.gen(function* () {
          const closing = yield* Effect.forkChild(Effect.flip(connect));
          yield* (yield* code).cancel;
          assert.strictEqual((yield* Fiber.join(closing))._tag, "SignerRejected");

          const refusing = yield* Effect.forkChild(Effect.flip(connect));
          const proposal = yield* scan(relay, (yield* code).uri);
          yield* proposal.reject({ code: 5000, message: "User rejected." });
          assert.strictEqual((yield* Fiber.join(refusing))._tag, "SignerRejected");
          assert.strictEqual((yield* Connection.get).status, "disconnected");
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
          const asking = yield* Effect.forkChild(
            Effect.flip(requested(provider, { method: "eth_requestAccounts" })),
          );
          yield* Effect.forkChild(connect);
          const { uri } = yield* code;

          yield* Connection.disconnect;
          const shown = yield* Stream.runHead(WalletConnect.pairing);
          assert.isUndefined(Option.getOrThrow(shown));
          assert.strictEqual((yield* Fiber.join(asking)).code, 4001);

          // a phone that scans it late finds a proposal, and nobody who reads its answer
          yield* (yield* scan(relay, uri)).halfway;
          const again = yield* Effect.forkChild(connect);
          const next = yield* code;
          assert.notStrictEqual(next.uri, uri);
          yield* (yield* scan(relay, next.uri)).approve({ namespaces: approving([1]) });
          assert.strictEqual((yield* Fiber.join(again)).status, "connected");
          assert.strictEqual((yield* WalletConnect.sessions).length, 1);
        }).pipe(Effect.provide(page(relay, yield* store)));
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
        assert.strictEqual((yield* Connection.get).status, "disconnected");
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
