import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Logger, References } from "effect";
import { TestClock } from "effect/testing";
import type { Signer } from "../../../src/index.ts";
import {
  alice,
  asked,
  bob,
  deaf,
  gives,
  locked,
  over,
  paramsOf,
  refuses,
  settled,
  until,
  wallet,
  wire,
} from "./scripted.ts";

const atomic = (status: string) => ({ atomic: { status } });

describe("Signer.wallet: capabilities", () => {
  it.effect("are those of the chain, with what holds on every chain merged in", () =>
    Effect.gen(function* () {
      const provider = wallet({
        wallet_getCapabilities: gives({
          "0x0": { flowControl: { supported: true }, atomic: atomic("unsupported").atomic },
          "0x2105": { ...atomic("ready"), paymasterService: { supported: true } },
        }),
      });
      const signer = yield* over(provider);
      assert.deepStrictEqual(yield* signer.capabilities(alice, 8453), {
        atomic: "ready",
        unattended: false,
        all: {
          flowControl: { supported: true },
          atomic: { status: "ready" },
          paymasterService: { supported: true },
        },
      });
      assert.deepStrictEqual(paramsOf(provider, "wallet_getCapabilities"), [
        [wire.alice, ["0x2105"]],
      ]);
    }),
  );

  it.effect("say `atomic` as the wallet says it, and unsupported for anything else", () =>
    Effect.gen(function* () {
      const said = (capabilities: unknown) =>
        Effect.gen(function* () {
          const signer = yield* over(wallet({ wallet_getCapabilities: gives(capabilities) }));
          return (yield* signer.capabilities(alice, 1)).atomic;
        });
      assert.strictEqual(yield* said({ "0x1": atomic("supported") }), "supported");
      assert.strictEqual(yield* said({ "0x1": atomic("ready") }), "ready");
      assert.strictEqual(yield* said({ "0x1": atomic("unsupported") }), "unsupported");
      // on every chain
      assert.strictEqual(yield* said({ "0x0": atomic("supported") }), "supported");
      // no `atomic` entry, another chain, or a status EIP-5792 does not have
      assert.strictEqual(yield* said({ "0x1": { paymasterService: {} } }), "unsupported");
      assert.strictEqual(yield* said({ "0xa": atomic("supported") }), "unsupported");
      assert.strictEqual(yield* said({}), "unsupported");
      assert.strictEqual(yield* said({ "0x1": atomic("maybe") }), "unsupported");
    }),
  );

  for (const code of [-32601, -32004, 4200]) {
    it.effect(`are none for a wallet without the method (${code})`, () =>
      Effect.gen(function* () {
        const signer = yield* over(wallet({ wallet_getCapabilities: refuses(code) }));
        assert.deepStrictEqual(yield* signer.capabilities(alice, 1), {
          atomic: "unsupported",
          unattended: false,
          all: {},
        });
      }),
    );
  }

  it.effect("are asked once per account and chain, and kept", () =>
    Effect.gen(function* () {
      const provider = wallet({ wallet_getCapabilities: gives({ "0x1": atomic("supported") }) });
      const signer = yield* over(provider);
      yield* signer.capabilities(alice, 1);
      yield* signer.capabilities(alice, 1);
      assert.strictEqual(asked(provider).length, 1);
      yield* signer.capabilities(alice, 10);
      yield* signer.capabilities(bob, 1);
      yield* signer.capabilities(alice, 10);
      yield* signer.capabilities(bob, 1);
      assert.deepStrictEqual(paramsOf(provider, "wallet_getCapabilities"), [
        [wire.alice, ["0x1"]],
        [wire.alice, ["0xa"]],
        [wire.bob, ["0x1"]],
      ]);
    }),
  );

  it.effect("are kept when the wallet changes chain: the chain is in what they are kept by", () =>
    Effect.gen(function* () {
      const provider = wallet({ wallet_getCapabilities: gives({ "0x1": atomic("supported") }) });
      const signer = yield* over(provider);
      yield* signer.capabilities(alice, 1);
      // `onWrongChain: "switch"` moves the wallet before a send: what was asked stays true
      provider.emit("chainChanged", "0xa");
      yield* signer.capabilities(alice, 1);
      assert.strictEqual(asked(provider).length, 1);
      // and the signer does not listen to it
      assert.strictEqual(provider.listenerCount("chainChanged"), 0);
    }),
  );

  it.effect("are asked again after accountsChanged", () =>
    Effect.gen(function* () {
      const provider = wallet({ wallet_getCapabilities: gives({ "0x1": atomic("supported") }) });
      const signer = yield* over(provider);
      yield* signer.capabilities(alice, 1);
      provider.emit("accountsChanged", [bob]);
      yield* signer.capabilities(alice, 1);
      yield* signer.capabilities(alice, 1);
      assert.strictEqual(asked(provider).length, 2);
    }),
  );

  it.effect("are kept for every chain of the answer, not only the one asked", () =>
    Effect.gen(function* () {
      // as Ambire and Base Account answer: for every chain, whatever was asked
      const provider = wallet({
        wallet_getCapabilities: gives({
          "0x0": { flowControl: { supported: true } },
          "0x1": atomic("supported"),
          "0x2105": atomic("ready"),
        }),
      });
      const signer = yield* over(provider);
      assert.strictEqual((yield* signer.capabilities(alice, 1)).atomic, "supported");
      const onBase = yield* signer.capabilities(alice, 8453);
      assert.deepStrictEqual(onBase, {
        atomic: "ready",
        unattended: false,
        all: { flowControl: { supported: true }, atomic: { status: "ready" } },
      });
      assert.deepStrictEqual(paramsOf(provider, "wallet_getCapabilities"), [[wire.alice, ["0x1"]]]);
      // a chain the answer left out is asked for
      yield* signer.capabilities(alice, 10);
      assert.deepStrictEqual(paramsOf(provider, "wallet_getCapabilities"), [
        [wire.alice, ["0x1"]],
        [wire.alice, ["0xa"]],
      ]);
    }),
  );

  it.effect("are not kept when the wallet changed while it answered", () =>
    Effect.gen(function* () {
      const provider = wallet({
        wallet_getCapabilities: () =>
          Effect.sync(() => {
            provider.emit("accountsChanged", [bob]);
            return { "0x1": atomic("supported") };
          }),
      });
      const signer = yield* over(provider);
      yield* signer.capabilities(alice, 1);
      yield* signer.capabilities(alice, 1);
      assert.strictEqual(asked(provider).length, 2);
    }),
  );

  it.effect("fail when the wallet is locked or gone, and a failure is not kept", () =>
    Effect.gen(function* () {
      let code: number | undefined = 4100;
      const provider = wallet({
        wallet_getCapabilities: () =>
          code === undefined
            ? Effect.succeed({ "0x1": atomic("supported") })
            : Effect.fail({ code, message: "no" }),
      });
      const signer = yield* over(provider);
      const failed = Effect.flip(signer.capabilities(alice, 1));
      const error = yield* failed;
      assert.strictEqual(error.reason._tag, "Unauthorized");
      assert.strictEqual(error.message, "The wallet could not say what it can do on chain 1: no");
      code = 4900;
      assert.strictEqual((yield* failed).reason._tag, "Disconnected");
      code = 4901;
      assert.strictEqual((yield* failed).reason._tag, "Disconnected");
      code = undefined;
      assert.strictEqual((yield* signer.capabilities(alice, 1)).atomic, "supported");
      assert.strictEqual(asked(provider).length, 4);
    }),
  );

  it.effect(
    "are none when the wallet fails otherwise: not kept, and logged at the Debug level",
    () =>
      Effect.gen(function* () {
        const logs: Array<string> = [];
        // Ambire, asked for an account in lowercase; a refusal; an answer that does not read
        const failures = [
          refuses(-32603, "account 0xa1a1 does not exist"),
          refuses(4001),
          gives({ "0x1": true }),
          gives({ "0x1": atomic("supported") }),
        ];
        let call = 0;
        const provider = wallet({ wallet_getCapabilities: (params) => failures[call++]!(params) });
        const signer = yield* over(provider);
        const capabilities = signer
          .capabilities(alice, 1)
          .pipe(
            Effect.provide(
              Logger.layer([Logger.map(Logger.formatLogFmt, (line) => void logs.push(line))]),
            ),
            Effect.provideService(References.MinimumLogLevel, "Debug"),
          );
        for (let none = 0; none < 3; none++) {
          assert.deepStrictEqual(yield* capabilities, {
            atomic: "unsupported",
            unattended: false,
            all: {},
          });
        }
        assert.strictEqual((yield* capabilities).atomic, "supported");
        assert.strictEqual(asked(provider).length, 4);
        // The wallet's transport logs each request as well: the plan's lines are these.
        const planned = logs.filter((line) => line.includes("Planned with no capability"));
        assert.strictEqual(planned.length, 3);
        assert.include(planned[0], "level=DEBUG");
        assert.include(planned[0], "account 0xa1a1 does not exist. Planned with no capability");
      }),
  );

  it.effect("are asked every time of a provider that cannot be listened to", () =>
    Effect.gen(function* () {
      const provider = wallet({ wallet_getCapabilities: gives({ "0x1": atomic("supported") }) });
      const signer = yield* over(deaf(provider));
      yield* signer.capabilities(alice, 1);
      yield* signer.capabilities(alice, 1);
      assert.strictEqual(asked(provider).length, 2);
    }),
  );
});

describe("Signer.wallet: capabilities of a wallet that is slow to say them", () => {
  const none: Signer.Capabilities = { atomic: "unsupported", unattended: false, all: {} };
  const supported: Signer.Capabilities = {
    atomic: "supported",
    unattended: false,
    all: { atomic: { status: "supported" } },
  };

  /** Asks in a fiber of its own, and lets it reach the wallet. */
  const asking = (
    ask: Effect.Effect<unknown, unknown>,
    provider: { requests: ReadonlyArray<unknown> },
    sent: number,
  ) =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(ask);
      yield* until(() => provider.requests.length === sent);
      yield* settled;
      return fiber;
    });

  it.effect("are none after 3 s without an answer, and that is not kept", () =>
    Effect.gen(function* () {
      const { provider } = locked({ "0x1": atomic("supported") });
      const signer = yield* over(provider);
      const first = yield* asking(signer.capabilities(alice, 1), provider, 1);
      yield* TestClock.adjust("2999 millis");
      assert.isUndefined(first.pollUnsafe());
      yield* TestClock.adjust("1 millis");
      assert.deepStrictEqual(yield* Fiber.join(first), none);
      // The ask is still out: the next one waits for it, 3 s at most, and asks nothing.
      const second = yield* asking(signer.capabilities(alice, 1), provider, 1);
      yield* TestClock.adjust("3 seconds");
      assert.deepStrictEqual(yield* Fiber.join(second), none);
      assert.deepStrictEqual(asked(provider), ["wallet_getCapabilities"]);
    }),
  );

  it.effect("wait as long as `capabilitiesRequestTimeout` says", () =>
    Effect.gen(function* () {
      const { provider } = locked({ "0x1": atomic("supported") });
      const signer = yield* over(provider, { capabilitiesRequestTimeout: "1 second" });
      const fiber = yield* asking(signer.capabilities(alice, 1), provider, 1);
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(yield* Fiber.join(fiber), none);
    }),
  );

  it.effect("are kept when the answer comes late: the next ask has it, and sends nothing", () =>
    Effect.gen(function* () {
      const { provider, unlock } = locked({ "0x1": atomic("supported") });
      const signer = yield* over(provider);
      const first = yield* asking(signer.capabilities(alice, 1), provider, 1);
      yield* TestClock.adjust("3 seconds");
      assert.deepStrictEqual(yield* Fiber.join(first), none);
      // the user types their password: the wallet answers the ask that nobody waits for
      yield* unlock;
      assert.deepStrictEqual(yield* signer.capabilities(alice, 1), supported);
      assert.deepStrictEqual(yield* signer.capabilities(alice, 1), supported);
      assert.strictEqual(asked(provider).length, 1);
    }),
  );

  it.effect("are asked once for two who ask at once", () =>
    Effect.gen(function* () {
      const { provider, unlock } = locked({ "0x1": atomic("supported") });
      const signer = yield* over(provider);
      const both = yield* asking(
        Effect.all([signer.capabilities(alice, 1), signer.capabilities(alice, 1)], {
          concurrency: "unbounded",
        }),
        provider,
        1,
      );
      yield* unlock;
      assert.deepStrictEqual(yield* Fiber.join(both), [supported, supported]);
      assert.strictEqual(asked(provider).length, 1);
    }),
  );

  it.effect(
    "are asked again after accountsChanged, and an answer to an earlier ask is not kept",
    () =>
      Effect.gen(function* () {
        let call = 0;
        const first = locked({ "0x1": atomic("supported") });
        const provider = wallet({
          wallet_getCapabilities: (params) =>
            call++ === 0
              ? Effect.promise(() =>
                  first.provider.request({ method: "wallet_getCapabilities", params }),
                )
              : Effect.succeed({}),
        });
        const signer = yield* over(provider);
        const before = yield* asking(signer.capabilities(alice, 1), provider, 1);
        provider.emit("accountsChanged", [bob]);
        // the ask that is out was for the accounts before: it is not waited for
        assert.deepStrictEqual(yield* signer.capabilities(alice, 1), none);
        assert.strictEqual(asked(provider).length, 2);
        yield* first.unlock;
        assert.deepStrictEqual(yield* Fiber.join(before), supported);
        // what it said is not kept: the answer after the change is
        assert.deepStrictEqual(yield* signer.capabilities(alice, 1), none);
        assert.strictEqual(asked(provider).length, 2);
      }),
  );
});
