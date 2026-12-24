import { assert, describe, it } from "@effect/vitest";
import { Duration, Effect, Fiber, Queue, Stream } from "effect";
import { TestClock } from "effect/testing";
import type { WalletConnect } from "../../src/index.ts";
import { app, chains, connected } from "../harness/app.ts";
import { requested, until } from "../harness/ask.ts";
import { alice, approving, metadata, scan } from "../harness/wallet.ts";

/** The code shown now, and the one after. */
const shown = (service: WalletConnect.WalletConnect["Service"]) =>
  Effect.gen(function* () {
    const codes = yield* Queue.unbounded<WalletConnect.Code | undefined>();
    yield* service.pairing.pipe(
      Stream.runForEach((code) => Queue.offer(codes, code)),
      Effect.forkScoped,
    );
    return codes;
  });

describe("connect", () => {
  it.effect("shows a code, and gives the session a wallet approved", () =>
    Effect.gen(function* () {
      const { relay, service } = yield* app;
      const codes = yield* shown(service);
      assert.isUndefined(yield* Queue.take(codes));
      const { approval, uri } = yield* service.connect({ chains });
      assert.match(
        uri,
        /^wc:[0-9a-f]{64}@2\?expiryTimestamp=300&relay-protocol=irn&symKey=[0-9a-f]{64}$/,
      );
      assert.strictEqual((yield* Queue.take(codes))?.uri, uri);
      const proposal = yield* scan(relay, uri);
      const wallet = yield* proposal.approve({ namespaces: approving([1, 8453]) });
      const session = yield* approval;
      assert.isUndefined(yield* Queue.take(codes));
      assert.strictEqual(session.topic, wallet.topic);
      assert.deepStrictEqual(session.peer, metadata);
      assert.isTrue(yield* Effect.orDie(wallet.settled));
      const approved = yield* session.get;
      assert.deepStrictEqual(
        approved.accounts.map(({ address, chainId }) => [chainId, address]),
        [
          [1, alice.toLowerCase()],
          [8453, alice.toLowerCase()],
        ],
      );
      assert.strictEqual(approved.expiresAt.epochMilliseconds, Duration.toMillis("7 days"));
      assert.deepStrictEqual(yield* service.sessions, [session]);
    }),
  );

  it.effect("tells the wallet what the app says of itself, and its properties", () =>
    Effect.gen(function* () {
      const sessionProperties = { expiry: "1 day" };
      const scopedProperties = { "eip155:8453": { paymaster: { url: "https://example.com" } } };
      const { proposal } = yield* connected(undefined, {
        methods: ["personal_sign"],
        sessionProperties,
        scopedProperties,
      });
      const { params } = proposal;
      assert.deepStrictEqual(params["sessionProperties"], sessionProperties);
      assert.deepStrictEqual(params["scopedProperties"], scopedProperties);
      assert.deepStrictEqual(params["requiredNamespaces"], {});
      assert.deepStrictEqual(params["optionalNamespaces"], {
        eip155: {
          chains: ["eip155:1", "eip155:8453"],
          methods: ["personal_sign"],
          events: ["chainChanged", "accountsChanged"],
        },
      });
    }),
  );

  it.effect("starts on the first chain of the app that the wallet approved", () =>
    Effect.gen(function* () {
      // one the app did not ask for comes first, and the first one it asked for is missing
      const { session } = yield* connected({ namespaces: approving([137, 8453]) });
      assert.strictEqual(
        yield* Effect.orDie(requested(session, { method: "eth_chainId" })),
        "0x2105",
      );
      const { accounts } = yield* session.get;
      assert.deepStrictEqual(
        accounts.map(({ chainId }) => chainId),
        [137, 8453],
      );
    }),
  );

  it.effect("takes a settle that has less than the specification asks, and more", () =>
    Effect.gen(function* () {
      const { session } = yield* connected({
        namespaces: {
          "eip155:8453": { accounts: [`eip155:8453:${alice}`], methods: ["personal_sign"] },
          cosmos: {
            accounts: ["cosmos:cosmoshub-4:cosmos1t2uflqwqe0fsj0shcfkrvpukewcw40yjj6hdc0"],
          },
        },
        expiry: "soon" as never,
        controller: { metadata: { name: "Bare", icons: "none" }, unknown: true },
        sessionProperties: null,
        scopedProperties: [],
        more: { of: "it" },
      });
      assert.deepStrictEqual(session.peer, { name: "Bare", description: "", url: "", icons: [] });
      const { accounts, events, methods } = yield* session.get;
      assert.deepStrictEqual([accounts.length, methods, events], [1, ["personal_sign"], []]);
    }),
  );

  it.effect(
    "fails with `Unsupported` when no chain the app asked for is approved, and says so to the wallet",
    () =>
      Effect.gen(function* () {
        const { relay, service } = yield* app;
        const { approval, uri } = yield* service.connect({ chains });
        const proposal = yield* scan(relay, uri);
        const wallet = yield* proposal.approve({ namespaces: approving([137]) });
        const error = yield* Effect.flip(approval);
        assert(error._tag === "WalletConnectError");
        assert.strictEqual(error.reason, "Unsupported");
        assert.include(error.message, "asked for 1, 8453, and got 137");
        const refused = yield* Effect.flip(wallet.settled);
        assert.deepInclude(refused, { code: 5100 });
        // the wallet keeps no session the app does not have
        const { method } = yield* Queue.take(wallet.inbox);
        assert.strictEqual(method, "wc_sessionDelete");
        assert.deepStrictEqual(yield* service.sessions, []);
      }),
  );

  for (const [code, tag] of [
    [5000, "SignerRejected"],
    [5002, "SignerRejected"],
    [4001, "SignerRejected"],
    [5100, "WalletConnectError"],
    [undefined, "WalletConnectError"],
  ] as const) {
    it.effect(`fails with ${tag} when the wallet refuses with ${code ?? "no code"}`, () =>
      Effect.gen(function* () {
        const { relay, service } = yield* app;
        const codes = yield* shown(service);
        yield* Queue.take(codes);
        const { approval, uri } = yield* service.connect({ chains });
        yield* Queue.take(codes);
        const proposal = yield* scan(relay, uri);
        yield* proposal.reject({ ...(code === undefined ? {} : { code }), message: "No." });
        const error = yield* Effect.flip(approval);
        assert.strictEqual(error._tag, tag);
        if (error._tag === "WalletConnectError") {
          assert.strictEqual(error.reason, "Unsupported");
          assert.include(error.message, "No.");
        }
        assert.isUndefined(yield* Queue.take(codes));
      }),
    );
  }

  it.effect("fails with `NoAnswer` when nobody scans the code in five minutes", () =>
    Effect.gen(function* () {
      const { service } = yield* app;
      const codes = yield* shown(service);
      yield* Queue.take(codes);
      const { approval } = yield* service.connect({ chains });
      yield* Queue.take(codes);
      const waiting = yield* Effect.forkChild(Effect.flip(approval));
      yield* TestClock.adjust("299 seconds");
      assert.isUndefined(waiting.pollUnsafe());
      yield* TestClock.adjust("1 second");
      const error = yield* Fiber.join(waiting);
      assert(error._tag === "WalletConnectError");
      assert.strictEqual(error.reason, "NoAnswer");
      assert.include(error.message, "show a new one");
      assert.isUndefined(yield* Queue.take(codes));
    }),
  );

  it.effect("fails with `NoAnswer` when a wallet approves and does not say what", () =>
    Effect.gen(function* () {
      const { relay, service } = yield* app;
      const { approval, uri } = yield* service.connect({ chains });
      const codes = yield* shown(service);
      yield* Queue.take(codes);
      const proposal = yield* scan(relay, uri);
      yield* proposal.halfway;
      // the code is hidden as soon as a wallet has it
      assert.isUndefined(yield* Queue.take(codes));
      const waiting = yield* Effect.forkChild(Effect.flip(approval));
      yield* TestClock.adjust("1 minute");
      const error = yield* Fiber.join(waiting);
      assert(error._tag === "WalletConnectError");
      assert.strictEqual(error.reason, "NoAnswer");
    }),
  );

  it.effect("fails with `SignerRejected` when the person closes the code", () =>
    Effect.gen(function* () {
      const { service } = yield* app;
      const { approval } = yield* service.connect({ chains });
      const codes = yield* shown(service);
      yield* (yield* Queue.take(codes))!.cancel;
      const error = yield* Effect.flip(approval);
      assert.strictEqual(error._tag, "SignerRejected");
      assert.isUndefined(yield* Queue.take(codes));
    }),
  );

  it.effect("gives the code up when the approval is interrupted: no session is left behind", () =>
    Effect.gen(function* () {
      const { relay, service } = yield* app;
      const { approval, uri } = yield* service.connect({ chains });
      const waiting = yield* Effect.forkChild(approval, { startImmediately: true });
      const proposal = yield* scan(relay, uri);
      yield* Fiber.interrupt(waiting);
      const wallet = yield* proposal.approve({ namespaces: approving([1]) });
      const settled = yield* Effect.forkChild(wallet.settled);
      yield* TestClock.adjust("1 minute");
      assert.isUndefined(settled.pollUnsafe());
      assert.deepStrictEqual(yield* service.sessions, []);
    }),
  );

  it.effect("hides only its own code: a second one that is shown stays", () =>
    Effect.gen(function* () {
      const { service } = yield* app;
      const first = yield* service.connect({ chains });
      const second = yield* service.connect({ chains });
      const codes = yield* shown(service);
      const code = yield* Queue.take(codes);
      assert.strictEqual(code?.uri, second.uri);
      const waiting = yield* Effect.forkChild(first.approval, { startImmediately: true });
      yield* Fiber.interrupt(waiting);
      yield* code!.cancel;
      yield* Effect.flip(second.approval);
      assert.isUndefined(yield* Queue.take(codes));
    }),
  );

  it.effect("has the session in `changes` as soon as it is made", () =>
    Effect.gen(function* () {
      const { relay, service } = yield* app;
      const made = yield* Effect.forkChild(until(service, (sessions) => sessions.length === 1));
      const { uri } = yield* service.connect({ chains });
      const proposal = yield* scan(relay, uri);
      yield* proposal.approve({ namespaces: approving([1]) });
      yield* Fiber.join(made);
    }),
  );
});
