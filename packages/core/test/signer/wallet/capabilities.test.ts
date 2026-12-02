import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { alice, asked, bob, deaf, gives, over, paramsOf, refuses, wallet } from "./scripted.ts";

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
      assert.deepStrictEqual(paramsOf(provider, "wallet_getCapabilities"), [[alice, ["0x2105"]]]);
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
        [alice, ["0x1"]],
        [alice, ["0xa"]],
        [bob, ["0x1"]],
      ]);
    }),
  );

  for (const [event, payload] of [
    ["chainChanged", "0xa"],
    ["accountsChanged", [bob]],
  ] as const) {
    it.effect(`are asked again after ${event}`, () =>
      Effect.gen(function* () {
        const provider = wallet({ wallet_getCapabilities: gives({ "0x1": atomic("supported") }) });
        const signer = yield* over(provider);
        yield* signer.capabilities(alice, 1);
        provider.emit(event, payload);
        yield* signer.capabilities(alice, 1);
        yield* signer.capabilities(alice, 1);
        assert.strictEqual(asked(provider).length, 2);
      }),
    );
  }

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

  it.effect("fail as the wallet refuses, and a failure is not kept", () =>
    Effect.gen(function* () {
      let code: number | undefined = 4100;
      const provider = wallet({
        wallet_getCapabilities: () =>
          code === undefined
            ? Effect.succeed({ "0x1": atomic("supported") })
            : Effect.fail({ code, message: "no" }),
      });
      const signer = yield* over(provider);
      const reason = Effect.map(
        Effect.flip(signer.capabilities(alice, 1)),
        (error) => error.reason,
      );
      assert.strictEqual(yield* reason, "Unauthorized");
      code = 4900;
      assert.strictEqual(yield* reason, "Disconnected");
      // a refusal of the user is no answer about capabilities: it has no row here
      code = 4001;
      const error = yield* Effect.flip(signer.capabilities(alice, 1));
      assert.strictEqual(error.reason, "Unknown");
      assert.strictEqual(error.cause?._tag === "RpcError" && error.cause.code, 4001);
      assert.strictEqual(error.message, "The wallet could not say what it can do on chain 1: no");
      code = undefined;
      assert.strictEqual((yield* signer.capabilities(alice, 1)).atomic, "supported");
      assert.strictEqual(asked(provider).length, 4);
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
