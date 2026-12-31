import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Queue, Result } from "effect";
import { TestClock } from "effect/testing";
import { Deadline } from "@ethect/core/Eip1193";
import * as Signer from "@ethect/core/Signer";
import { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import { connected, start, store } from "../harness/app.ts";
import { memory, requested, until } from "../harness/ask.ts";
import { settled } from "../harness/clock.ts";
import { tap } from "../harness/tap.ts";
import { alice, approving, bob, scan } from "../harness/wallet.ts";

const mail = {
  types: { Mail: [{ name: "contents", type: "string" }] },
  primaryType: "Mail",
  domain: {},
  message: { contents: "Hello" },
} as const;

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

  it.effect("gives the data of an error as the wallet does", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected();
      const sending = yield* Effect.forkChild(
        Effect.flip(requested(session, { method: "eth_sendTransaction", params: [] })),
      );
      const request = yield* Queue.take(wallet.inbox);
      const why = { code: 3, message: "execution reverted", data: "0x08c379a0" };
      yield* wallet.answer(request, Result.fail(why));
      assert.deepInclude(yield* Fiber.join(sending), why);
    }),
  );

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

  it.effect("says where to look when the wallet does not answer in 15 minutes", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected();
      const signing = yield* Effect.forkChild(
        Effect.flip(requested(session, { method: "personal_sign", params: [] })),
      );
      yield* wallet.next;
      yield* TestClock.adjust("15 minutes");
      assert.isUndefined(signing.pollUnsafe());
      yield* TestClock.adjust("5 seconds");
      const error = yield* Fiber.join(signing);
      assert.strictEqual(error.code, -32603);
      assert.strictEqual(
        error.message,
        "The wallet did not answer personal_sign in 15 minutes. The wallet may have it: look in it first",
      );
      assert.deepStrictEqual(error.data, {
        _tag: "WalletConnectError",
        reason: { _tag: "NoAnswer" },
      });
      assert.instanceOf(error, Error);
    }),
  );

  describe("for a program that gives up", () => {
    const paying = { method: "eth_sendTransaction", params: [{ from: alice, to: bob }] };
    const limited = (session: WalletConnect.Session, deadline: number) =>
      Effect.provideService(requested(session, paying), Deadline, deadline);

    it.effect("tells the phone when it is over, and says so", () =>
      Effect.gen(function* () {
        const { published, relay } = tap(yield* memory);
        const { approval, uri } = yield* (yield* start(relay, yield* store)).connect();
        const wallet = yield* (yield* scan(relay, uri)).approve({ namespaces: approving([1]) });
        const session = yield* approval;
        yield* Effect.orDie(wallet.settled);
        const sending = yield* Effect.forkChild(Effect.flip(limited(session, 60_000)));
        // the relay keeps it for longer: it takes no shorter time
        assert.strictEqual((yield* wallet.next).expiryTimestamp, 60);
        // but sends it no more once it is over: a tab may sleep before it is sent
        assert.deepInclude(published.at(-1), { tag: 1108, ttl: 300, until: 60_000 });
        yield* TestClock.adjust("60 seconds");
        assert.isUndefined(sending.pollUnsafe());
        yield* TestClock.adjust("5 seconds");
        const error = yield* Fiber.join(sending);
        assert.strictEqual(
          error.message,
          "The wallet did not answer eth_sendTransaction before the time limit was over. The wallet may have it: look in it first",
        );
        assert.deepStrictEqual(error.data, {
          _tag: "WalletConnectError",
          reason: { _tag: "NoAnswer" },
        });
      }),
    );

    it.effect("never gives the phone longer than 15 minutes", () =>
      Effect.gen(function* () {
        const { session, wallet } = yield* connected();
        yield* Effect.forkChild(Effect.exit(limited(session, 3_600_000)));
        assert.strictEqual((yield* wallet.next).expiryTimestamp, 900);
      }),
    );

    it.effect("is not the limit of what only reads: others may wait for the same answer", () =>
      Effect.gen(function* () {
        const { session, wallet } = yield* connected({
          namespaces: approving([1], undefined, { methods: ["wallet_getCallsStatus"] }),
        });
        const status = { method: "wallet_getCallsStatus", params: ["0x01"] };
        yield* requested(session, status).pipe(
          Effect.provideService(Deadline, 60_000),
          Effect.exit,
          Effect.forkChild,
        );
        assert.strictEqual((yield* wallet.next).expiryTimestamp, 300);
      }),
    );

    it.effect("sends nothing once it is over", () =>
      Effect.gen(function* () {
        const { session, wallet } = yield* connected();
        yield* TestClock.adjust("1 minute");
        const error = yield* Effect.flip(limited(session, 60_000));
        assert.strictEqual(
          error.message,
          "The time limit was over before eth_sendTransaction was sent to the wallet: nothing was sent",
        );
        assert.deepStrictEqual(error.data, { sent: false });
        assert.strictEqual(yield* Queue.size(wallet.inbox), 0);
      }),
    );

    it.effect("leaves a signature to its own limit, when less than a second is left", () =>
      Effect.gen(function* () {
        const { session, wallet } = yield* connected();
        const timeout = "400 millis";
        for (const signature of [
          Signer.signMessage("Hello", { timeout }),
          Signer.signTypedData(mail, { timeout }),
        ]) {
          const signing = yield* signature.pipe(
            Effect.provide(session.signer),
            Effect.flip,
            Effect.forkChild,
          );
          yield* settled;
          yield* TestClock.adjust(timeout);
          const error = yield* Fiber.join(signing);
          assert.deepPropertyVal(error, "reason", { _tag: "TimedOut" });
          // nothing is shown there, and nobody was asked
          assert.include(error.message, "The wallet may still show its prompt, if it was asked");
        }
        assert.strictEqual(yield* Queue.size(wallet.inbox), 0);
      }),
    );
  });

  it.effect("waits for the wallet though the relay did not say that it has the request", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const unsure = new Relay.Error({
        reason: { _tag: "Unconfirmed" },
        message: "It may have it",
      });
      const service = yield* start(
        {
          ...relay,
          publish: (message) =>
            Effect.andThen(
              relay.publish(message),
              message.tag === 1108 ? Effect.fail(unsure) : Effect.void,
            ),
        },
        yield* store,
      );
      const { approval, uri } = yield* service.connect();
      const wallet = yield* (yield* scan(relay, uri)).approve({ namespaces: approving([1]) });
      const session = yield* approval;
      const sending = yield* Effect.forkChild(
        requested(session, { method: "eth_sendTransaction", params: [] }),
      );
      const asked = yield* wallet.next;
      yield* TestClock.adjust("1 minute");
      assert.isUndefined(sending.pollUnsafe());
      yield* asked.succeed("0xabc");
      assert.strictEqual(yield* Effect.orDie(Fiber.join(sending)), "0xabc");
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
  it.effect("is one the wallet approved: for another, a person connects again", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected();
      const error = yield* Effect.flip(requested(session, switching(10)));
      assert.strictEqual(error.code, 4901);
      assert.strictEqual(
        error.message,
        "The wallet approved no account on chain 10. Connect again with this chain in `chains`",
      );
      assert.strictEqual(yield* chainOf(session), "0x1");
      // the phone is not asked: it would show nothing, or say yes and approve no account there
      assert.strictEqual(yield* Queue.size(wallet.inbox), 0);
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

  it.effect("has an account on the chains it approved it on, and on no other", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected({
        namespaces: {
          eip155: {
            accounts: [`eip155:1:${alice}`, `eip155:8453:${bob}`],
            methods: ["personal_sign"],
            events: ["accountsChanged"],
          },
        },
      });
      const events = heard(session);
      // it has bob selected, which it approved on the other chain alone
      yield* wallet.event("accountsChanged", [`eip155:8453:${bob}`]);
      yield* Effect.orDie(wallet.ask("wc_sessionPing", {}));
      assert.deepStrictEqual(yield* accountsOf(session), [alice]);
      assert.deepStrictEqual(events, []);
      yield* Effect.orDie(requested(session, switching(8453)));
      assert.deepStrictEqual(yield* accountsOf(session), [bob]);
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

describe("a question that only reads", () => {
  const status = { method: "wallet_getCallsStatus", params: ["0x01"] };
  const capabilities = { method: "wallet_getCapabilities", params: [alice, ["0x1"]] };
  const reading = Effect.gen(function* () {
    const tapped = tap(yield* memory);
    const service = yield* start(tapped.relay, yield* store);
    const { approval, uri } = yield* service.connect();
    const proposal = yield* scan(tapped.relay, uri);
    const wallet = yield* proposal.approve({
      namespaces: approving([1, 8453], [alice], {
        methods: ["wallet_getCallsStatus", "wallet_getCapabilities", "personal_sign"],
      }),
    });
    const session = yield* approval;
    yield* Effect.orDie(wallet.settled);
    return { ...tapped, session, wallet };
  });
  const both = (session: WalletConnect.Session, request: typeof status | typeof capabilities) =>
    Effect.forkChild(
      Effect.orDie(
        Effect.all([requested(session, request), requested(session, request)], {
          concurrency: "unbounded",
        }),
      ),
    );

  it.effect("does not wake the phone, and is kept for the shortest time a relay takes", () =>
    Effect.gen(function* () {
      const { published, session, wallet } = yield* reading;
      yield* Effect.forkChild(Effect.exit(requested(session, status)));
      assert.strictEqual((yield* wallet.next).expiryTimestamp, 300);
      assert.deepInclude(published.at(-1), { tag: 1108, ttl: 300, prompt: false });
      yield* Effect.forkChild(Effect.exit(requested(session, { method: "personal_sign" })));
      yield* wallet.next;
      assert.deepInclude(published.at(-1), { tag: 1108, ttl: 900, prompt: true });
    }),
  );

  it.effect("is asked once for all who wait, and 5 seconds later at the soonest", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* reading;
      const first = yield* both(session, status);
      yield* (yield* wallet.next).succeed({ status: 100 });
      assert.deepStrictEqual(yield* Fiber.join(first), [{ status: 100 }, { status: 100 }]);
      yield* TestClock.adjust("4 seconds");
      assert.deepStrictEqual(yield* Effect.orDie(requested(session, status)), { status: 100 });
      assert.strictEqual(yield* Queue.size(wallet.inbox), 0);
      // another batch is another question
      yield* Effect.forkChild(Effect.exit(requested(session, { ...status, params: ["0x02"] })));
      yield* wallet.next;
      yield* TestClock.adjust("1 second");
      const second = yield* both(session, status);
      yield* (yield* wallet.next).succeed({ status: 200 });
      assert.deepStrictEqual(yield* Fiber.join(second), [{ status: 200 }, { status: 200 }]);
    }),
  );

  it.effect("is kept for the 100 batches asked for last", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* reading;
      const read = (batch: number) =>
        Effect.gen(function* () {
          const asking = yield* Effect.forkChild(
            Effect.orDie(requested(session, { ...status, params: [`0x${batch.toString(16)}`] })),
          );
          yield* (yield* wallet.next).succeed({ status: batch });
          return yield* Fiber.join(asking);
        });
      yield* Effect.forEach(
        Array.from({ length: 101 }, (_, batch) => batch),
        read,
      );
      // nothing holds the first any more: the wallet is asked again
      assert.deepStrictEqual(yield* read(0), { status: 0 });
    }),
  );

  it.effect("has what the wallet can do once, until the wallet approves something else", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* reading;
      const answer = { "0x1": { atomic: { status: "supported" } } };
      // a failure is not kept
      const failing = yield* both(session, capabilities).pipe(Effect.map(Fiber.await));
      yield* (yield* wallet.next).refuse(-32000, "busy");
      assert.isTrue(Exit.isFailure(yield* failing));
      const asking = yield* both(session, capabilities);
      yield* (yield* wallet.next).succeed(answer);
      assert.deepStrictEqual(yield* Fiber.join(asking), [answer, answer]);
      yield* TestClock.adjust("1 day");
      assert.deepStrictEqual(yield* Effect.orDie(requested(session, capabilities)), answer);
      assert.strictEqual(yield* Queue.size(wallet.inbox), 0);
      yield* Effect.orDie(
        wallet.ask("wc_sessionUpdate", {
          namespaces: approving([1], [alice], { methods: ["wallet_getCapabilities"] }),
        }),
      );
      const again = yield* both(session, capabilities);
      yield* (yield* wallet.next).succeed({ "0x1": {} });
      assert.deepStrictEqual(yield* Fiber.join(again), [{ "0x1": {} }, { "0x1": {} }]);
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
      const lost = yield* Fiber.join(signing);
      assert.strictEqual(lost.code, 4900);
      // it was asked: nobody can say here that the wallet did not do it
      assert.include(lost.message, "ended before the wallet answered personal_sign");
      assert.include(lost.message, "The wallet may have it: look in it first");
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
      for (const method of [
        "eth_accounts",
        "eth_requestAccounts",
        "eth_chainId",
        "personal_sign",
      ]) {
        const late = yield* Effect.flip(requested(session, { method }));
        assert.deepStrictEqual([late.code, late.message.includes("connect again")], [4900, true]);
        assert.deepStrictEqual(late.data, {
          _tag: "WalletConnectError",
          reason: { _tag: "Ended" },
          sent: false,
        });
      }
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
      const [, why] = events[1]!;
      assert.instanceOf(why, Error);
      assert.strictEqual((why as Error & { readonly code?: number }).code, 4900);
      assert.deepStrictEqual((yield* session.get).accounts, []);
    }),
  );

  it.effect("by the wallet, as a payment is asked for: it is said not to be sent", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* connected();
      yield* wallet.end;
      const params = [{ from: alice, to: bob, value: "0x1" }];
      const error = yield* Effect.flip(
        requested(session, { method: "eth_sendTransaction", params }),
      );
      assert.deepInclude(error, {
        code: 4900,
        message: "This WalletConnect session is over: connect again",
        data: { _tag: "WalletConnectError", reason: { _tag: "Ended" }, sent: false },
      });
      assert.strictEqual(yield* Queue.size(wallet.inbox), 0);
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
