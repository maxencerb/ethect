import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Queue, Result } from "effect";
import { TestClock } from "effect/testing";
import type { WalletConnect } from "../../src/index.ts";
import { connected } from "../harness/app.ts";
import { requested, until } from "../harness/ask.ts";
import { alice, approving, bob } from "../harness/wallet.ts";

const switching = (chainId: number) => ({
  method: "wallet_switchEthereumChain",
  params: [{ chainId: `0x${chainId.toString(16)}` }],
});

/** The events of a session, in order. */
const heard = (session: WalletConnect.Session) => {
  const events: Array<readonly [string, unknown]> = [];
  for (const event of ["accountsChanged", "chainChanged", "disconnect", "message"]) {
    session.on(event, (payload: unknown) => events.push([event, payload]));
  }
  return events;
};

const accountsOf = (session: WalletConnect.Session) =>
  Effect.orDie(requested(session, { method: "eth_accounts" }));
const chainOf = (session: WalletConnect.Session) =>
  Effect.orDie(requested(session, { method: "eth_chainId" }));

describe("a session as a provider", () => {
  it.effect("answers for the accounts and the chain, and asks the wallet nothing", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected({
        namespaces: {
          eip155: {
            accounts: [`eip155:1:${alice}`, `eip155:1:${bob}`, `eip155:8453:${bob}`],
            methods: [],
            events: [],
          },
        },
      });
      assert.deepStrictEqual(yield* accountsOf(session), [alice, bob]);
      assert.deepStrictEqual(
        yield* Effect.orDie(requested(session, { method: "eth_requestAccounts" })),
        [alice, bob],
      );
      assert.strictEqual(yield* chainOf(session), "0x1");
      const events = heard(session);
      assert.isNull(yield* Effect.orDie(requested(session, switching(8453))));
      assert.deepStrictEqual(yield* accountsOf(session), [bob]);
      assert.deepStrictEqual(events, [
        ["chainChanged", "0x2105"],
        ["accountsChanged", [bob]],
      ]);
      assert.strictEqual(yield* Queue.size(wallet.inbox), 0);
    }),
  );

  it.effect("asks the wallet on the chain the app is on, with 15 minutes to answer", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected();
      yield* Effect.orDie(requested(session, switching(8453)));
      const params = [{ from: alice, to: bob, value: "0x1" }];
      const sending = yield* Effect.forkChild(
        requested(session, { method: "eth_sendTransaction", params }),
      );
      const asked = yield* wallet.next;
      assert.deepInclude(asked, {
        method: "eth_sendTransaction",
        params,
        chainId: "eip155:8453",
        expiryTimestamp: 900,
      });
      yield* asked.succeed("0xabc");
      assert.strictEqual(yield* Effect.orDie(Fiber.join(sending)), "0xabc");
    }),
  );

  for (const [said, code, message] of [
    [{ code: 5000, message: "User rejected." }, 4001, "User rejected."],
    [{ code: 4001, message: "Denied" }, 4001, "Denied"],
    [{ code: 5101, message: "Unsupported methods" }, 4200, "Unsupported methods"],
    [{ code: 3001, message: "Unauthorized method" }, 4200, "Unauthorized method"],
    [{ code: 5100, message: "Unsupported chains" }, 4902, "Unsupported chains"],
    [{ code: 4902, message: "Unrecognized chain ID." }, 4902, "Unrecognized chain ID."],
    [{ code: 4100, message: "Locked" }, 4100, "Locked"],
    [{ code: -32000, message: "nonce too low" }, -32000, "nonce too low"],
    [{ message: "" }, -32000, "The wallet refused personal_sign, and did not say why"],
  ] as const) {
    it.effect(`is rejected with ${code} when the wallet answers ${JSON.stringify(said)}`, () =>
      Effect.gen(function* () {
        const { session, wallet } = yield* connected();
        const signing = yield* Effect.forkChild(
          Effect.flip(requested(session, { method: "personal_sign", params: ["0x", alice] })),
        );
        const { refuse } = yield* wallet.next;
        yield* refuse("code" in said ? said.code : -32000, said.message);
        const error = yield* Fiber.join(signing);
        assert.deepStrictEqual([error.code, error.message], [code, message]);
        assert.instanceOf(error, Error);
      }),
    );
  }

  it.effect("does not send what the wallet did not approve", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected();
      const error = yield* Effect.flip(requested(session, { method: "eth_sign", params: [] }));
      assert.strictEqual(error.code, 4200);
      assert.include(error.message, "did not approve eth_sign on chain 1");
      const reading = yield* Effect.flip(requested(session, { method: "eth_getBalance" }));
      assert.include(reading.message, "a node is asked through a transport");
      assert.strictEqual(yield* Queue.size(wallet.inbox), 0);
    }),
  );

  it.effect("ends a request the wallet does not answer in 15 minutes", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected();
      const signing = yield* Effect.forkChild(
        Effect.flip(requested(session, { method: "personal_sign", params: [] })),
      );
      yield* wallet.next;
      yield* TestClock.adjust("15 minutes");
      const error = yield* Fiber.join(signing);
      assert.strictEqual(error.code, -32603);
      assert.include(error.message, "did not answer personal_sign in 15 minutes");
    }),
  );

  it.effect("says what is wrong with a request JSON cannot write", () =>
    Effect.gen(function* () {
      const { session } = yield* connected();
      const error = yield* Effect.flip(
        requested(session, { method: "eth_sendTransaction", params: [{ value: 1n }] }),
      );
      assert.strictEqual(error.code, -32602);
      assert.include(error.message, "such as a bigint");
    }),
  );

  it.effect(
    "writes the long integers of typed data as texts: a wallet drops a message with others",
    () =>
      Effect.gen(function* () {
        const { session, wallet } = yield* connected();
        const typed = `{"message":{"value":115792089237316195423570985008687907853269984665640564039457584007913129639935,"nonce":7,"note":"id 12345678901234567890 \\"1234567890123456789\\"","rate":-12345678901234567890,"part":1.12345678901234567890}}`;
        const signing = yield* Effect.forkChild(
          requested(session, { method: "eth_signTypedData_v4", params: [alice, typed] }),
        );
        const asked = yield* wallet.next;
        const [, sent] = asked.params as [string, string];
        assert.strictEqual(
          sent,
          `{"message":{"value":"115792089237316195423570985008687907853269984665640564039457584007913129639935","nonce":7,"note":"id 12345678901234567890 \\"1234567890123456789\\"","rate":"-12345678901234567890","part":1.12345678901234567890}}`,
        );
        yield* asked.succeed("0x");
        yield* Effect.orDie(Fiber.join(signing));
      }),
  );
});

describe("the chain", () => {
  it.effect("is one the wallet has to approve, when it did not", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected();
      const events = heard(session);
      const moving = yield* Effect.forkChild(requested(session, switching(10)));
      const asked = yield* wallet.next;
      // on a chain the wallet knows: it would drop a request for another
      assert.deepInclude(asked, { method: "wallet_switchEthereumChain", chainId: "eip155:1" });
      yield* asked.succeed(null);
      assert.isUndefined(moving.pollUnsafe());
      yield* Effect.orDie(wallet.ask("wc_sessionUpdate", { namespaces: approving([1, 8453, 10]) }));
      assert.isNull(yield* Effect.orDie(Fiber.join(moving)));
      assert.strictEqual(yield* chainOf(session), "0xa");
      assert.deepStrictEqual(events, [["chainChanged", "0xa"]]);
    }),
  );

  it.effect("stays when the wallet moves and approves no account there", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected();
      const moving = yield* Effect.forkChild(Effect.flip(requested(session, switching(10))));
      yield* (yield* wallet.next).succeed(null);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("5 seconds");
      const error = yield* Fiber.join(moving);
      assert.include(error.message, "approved no account on it");
      assert.strictEqual(yield* chainOf(session), "0x1");
    }),
  );

  it.effect("cannot be another one when the wallet approved no switch", () =>
    Effect.gen(function* () {
      const { session } = yield* connected({
        namespaces: approving([1], [alice], { methods: ["personal_sign"] }),
      });
      const error = yield* Effect.flip(requested(session, switching(10)));
      assert.strictEqual(error.code, 4902);
      assert.include(error.message, "Connect again with this chain in `chains`");
      const wrong = yield* Effect.flip(
        requested(session, { method: "wallet_switchEthereumChain", params: [] }),
      );
      assert.strictEqual(wrong.code, -32602);
    }),
  );
});

describe("what a wallet says", () => {
  it.effect("moves the app to a chain however it is written", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected();
      const events = heard(session);
      for (const [data, chain] of [
        [8453, "0x2105"],
        ["1", "0x1"],
        ["0x2105", "0x2105"],
        ["eip155:1", "0x1"],
        [{ not: "a chain" }, "0x2105"],
      ] as const) {
        yield* wallet.event("chainChanged", data, chain === "0x1" ? "eip155:1" : "eip155:8453");
        yield* Effect.orDie(wallet.ask("wc_sessionPing", {}));
        assert.strictEqual(yield* chainOf(session), chain);
      }
      assert.strictEqual(events.length, 5);
    }),
  );

  it.effect("puts the account it has selected first", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected({ namespaces: approving([1], [alice, bob]) });
      const events = heard(session);
      yield* wallet.event("accountsChanged", [`eip155:1:${bob}`]);
      yield* Effect.orDie(wallet.ask("wc_sessionPing", {}));
      assert.deepStrictEqual(yield* accountsOf(session), [bob, alice]);
      // a wallet that is locked says it has none: the session is still there
      yield* wallet.event("accountsChanged", []);
      yield* wallet.event("accountsChanged", [bob]);
      yield* Effect.orDie(wallet.ask("wc_sessionPing", {}));
      assert.deepStrictEqual(events, [["accountsChanged", [bob, alice]]]);
    }),
  );

  it.effect("changes the accounts with an update, which the page hears", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected();
      const events = heard(session);
      const update = (namespaces: object) => wallet.ask("wc_sessionUpdate", { namespaces });
      assert.isTrue(yield* Effect.orDie(update(approving([1, 10], [bob]))));
      assert.deepStrictEqual(events, [["accountsChanged", [bob]]]);
      // the chain the app is on is gone: it goes to one there is
      assert.isTrue(yield* Effect.orDie(update(approving([10], [bob]))));
      assert.deepStrictEqual(events.slice(1), [["chainChanged", "0xa"]]);
      // nothing on Ethereum is no session: it is refused, and the last one stays
      const refused = yield* Effect.flip(update({ solana: { accounts: [] } }));
      assert.deepInclude(refused, { code: 5103 });
      assert.deepStrictEqual(yield* accountsOf(session), [bob]);
    }),
  );

  it.effect("waits for the account of a chain that is said before it is approved", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected();
      const events = heard(session);
      yield* wallet.event("chainChanged", 10, "eip155:10");
      yield* Effect.orDie(wallet.ask("wc_sessionPing", {}));
      assert.deepStrictEqual(events, []);
      yield* Effect.orDie(wallet.ask("wc_sessionUpdate", { namespaces: approving([1, 10]) }));
      assert.deepStrictEqual(events, [["chainChanged", "0xa"]]);
    }),
  );

  it.effect("goes to the listeners of the app when it is an event it approved", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected({
        namespaces: approving([1], [alice], { events: ["message", "chainChanged"] }),
      });
      const events = heard(session);
      session.on("other", () => events.push(["other", undefined]));
      yield* wallet.event("message", { type: "note" });
      yield* wallet.event("other", 1);
      yield* wallet.event("nothing at all", undefined);
      yield* Effect.orDie(wallet.ask("wc_sessionPing", {}));
      assert.deepStrictEqual(events, [["message", { type: "note" }]]);
    }),
  );

  it.effect("ends nothing when it is unknown", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected();
      const answer = yield* Effect.forkChild(wallet.ask("wc_sessionNope", {}));
      yield* wallet.ask("wc_sessionRequest", { request: {} }).pipe(Effect.forkChild);
      yield* Effect.orDie(wallet.ask("wc_sessionPing", {}));
      assert.isUndefined(answer.pollUnsafe());
      assert.deepStrictEqual(yield* accountsOf(session), [alice]);
    }),
  );
});

describe("what a wallet can do", () => {
  const capabilities = (session: WalletConnect.Session, ...params: ReadonlyArray<unknown>) =>
    requested(session, { method: "wallet_getCapabilities", params });

  it.effect("is read from the session when it is said there, by chain and by account", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected({
        namespaces: approving([1, 8453], [alice, bob]),
        sessionProperties: { atomic: '{"status":"supported"}', name: "ignored", expiry: "1" },
        scopedProperties: {
          "eip155:8453": {
            paymasterService: { supported: true },
            [`eip155:8453:${bob}`]: { atomic: { status: "ready" } },
          },
        },
      });
      assert.deepStrictEqual(yield* Effect.orDie(capabilities(session, alice)), {
        "0x1": { atomic: { status: "supported" } },
        "0x2105": { atomic: { status: "supported" }, paymasterService: { supported: true } },
      });
      assert.deepStrictEqual(yield* Effect.orDie(capabilities(session, bob, ["0x2105"])), {
        "0x2105": { atomic: { status: "ready" } },
      });
      assert.strictEqual(yield* Queue.size(wallet.inbox), 0);
    }),
  );

  it.effect("is asked for when the session does not say it", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected();
      const asking = yield* Effect.forkChild(capabilities(session, alice, ["0x1"]));
      const asked = yield* wallet.next;
      assert.deepStrictEqual(asked.params, [alice, ["0x1"]]);
      yield* asked.succeed({ "0x1": {} });
      assert.deepStrictEqual(yield* Effect.orDie(Fiber.join(asking)), { "0x1": {} });
    }),
  );
});

describe("the end of a session", () => {
  it.effect("by the app: the wallet is told, and what waits ends", () =>
    Effect.gen(function* () {
      const { service, session, wallet } = yield* connected();
      const events = heard(session);
      const signing = yield* Effect.forkChild(
        Effect.flip(requested(session, { method: "personal_sign", params: [] })),
      );
      yield* wallet.next;
      yield* session.disconnect;
      assert.strictEqual((yield* Fiber.join(signing)).code, 4900);
      const { method, params } = yield* Queue.take(wallet.inbox);
      assert.strictEqual(method, "wc_sessionDelete");
      assert.deepStrictEqual(params, { code: 6000, message: "User disconnected." });
      assert.deepStrictEqual(
        events.map(([event]) => event),
        ["accountsChanged", "disconnect"],
      );
      assert.deepStrictEqual(yield* service.sessions, []);
      // a second time is of no use, and no harm
      yield* session.disconnect;
      assert.strictEqual(yield* Queue.size(wallet.inbox), 0);
      assert.deepStrictEqual(yield* accountsOf(session), []);
      const late = yield* Effect.flip(requested(session, { method: "personal_sign" }));
      assert.deepStrictEqual([late.code, late.message.includes("connect again")], [4900, true]);
    }),
  );

  it.effect("by the wallet", () =>
    Effect.gen(function* () {
      const { service, session, wallet } = yield* connected();
      const events = heard(session);
      yield* Effect.forkChild(wallet.ask("wc_sessionDelete", { code: 6000, message: "" }));
      yield* until(service, (sessions) => sessions.length === 0);
      assert.deepStrictEqual(
        events.map(([event]) => event),
        ["accountsChanged", "disconnect"],
      );
      assert.deepStrictEqual((yield* session.get).accounts, []);
    }),
  );

  it.effect("by its age, seven days after the wallet last extended it", () =>
    Effect.gen(function* () {
      const { service, session, wallet } = yield* connected();
      yield* TestClock.adjust("6 days");
      assert.isTrue(yield* Effect.orDie(wallet.ask("wc_sessionExtend", {})));
      yield* TestClock.adjust("6 days");
      assert.deepStrictEqual(yield* service.sessions, [session]);
      // for longer than seven days it cannot be asked, and an earlier end changes nothing
      yield* Effect.orDie(wallet.ask("wc_sessionExtend", { expiry: 1 }));
      yield* TestClock.adjust("23 hours");
      assert.deepStrictEqual(yield* service.sessions, [session]);
      yield* TestClock.adjust("1 hour");
      assert.deepStrictEqual(yield* service.sessions, []);
      const late = yield* Effect.result(requested(session, { method: "personal_sign" }));
      assert.isTrue(Result.isFailure(late));
    }),
  );
});
