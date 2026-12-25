import { assert, describe, it } from "@effect/vitest";
import { Clock, Effect, Exit, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { Address, Call, Erc20, Signer, Transport } from "../../src/index.ts";
import { mainnet } from "../../src/chains.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { programs } from "../harness/page.ts";
import { Alice, bob, pay } from "./local/kit.ts";

// What `reference/signer/sign-transaction` says of a signature with every field set: what is asked,
// and how long it takes when nobody answers.

const fields = {
  nonce: 3,
  gas: 80_000n,
  maxFeePerGas: 30n * 10n ** 9n,
  maxPriorityFeePerGas: 10n ** 9n,
};
const transfer = Erc20(Address.makeUnsafe(`0x${"ab".repeat(20)}`)).transfer(bob.address, 1n);

/** How an effect ends, and after how long on the clock. */
const timed = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const from = yield* Clock.currentTimeMillis;
    const running = yield* Effect.forkChild(
      Effect.gen(function* () {
        const exit = yield* Effect.exit(effect);
        return { exit, millis: (yield* Clock.currentTimeMillis) - from };
      }),
    );
    while (running.pollUnsafe() === undefined) yield* TestClock.adjust("100 millis");
    return yield* Fiber.join(running);
  });

/** A transport of mainnet, whose node says its chain when it is `up`, and never anything else. */
const mainnetOver = (node: { isUp: boolean }) => {
  const http = MockHttp.make((body) =>
    node.isUp && body.method === "eth_chainId"
      ? Effect.succeed(MockHttp.json(MockHttp.result(body, "0x1")))
      : node.isUp
        ? Effect.never
        : Effect.fail("away"),
  );
  const layer = Transport.layer(mainnet.pipe(Transport.http("https://node.example"))).pipe(
    Layer.provide(http.layer),
  );
  return { http, layer: Layer.merge(Alice, layer) };
};

describe("Signer.signTransaction, with every field set", () => {
  it.effect("offline, as the page has it: signed at once, a function too", () =>
    Effect.gen(function* () {
      const { signOffline } = yield* programs<{
        readonly signOffline: (
          call: Call.Call<unknown>,
          nonce: number,
        ) => Effect.Effect<Signer.Signed, unknown, Signer.Sender>;
      }>("reference/signer/sign-transaction", ["offline.ts"]);
      for (const call of [transfer, pay(bob.address)]) {
        const { exit, millis } = yield* timed(signOffline(call, 3));
        assert(Exit.isSuccess(exit));
        assert.deepInclude(exit.value, { nonce: 3, chainId: 1 });
        assert.strictEqual(millis, 0);
      }
    }).pipe(Effect.provide(Alice)),
  );

  it.effect(
    "a node that said its chain once: bytes ask nothing, a function takes two seconds",
    () => {
      const node = { isUp: true };
      const { http, layer } = mainnetOver(node);
      return Effect.gen(function* () {
        const bytes = yield* Call.encode(transfer);
        yield* Signer.signTransaction(bytes, { fields });
        assert.deepStrictEqual(
          http.bodies.map(({ method }) => method),
          ["eth_chainId"],
        );
        node.isUp = false;
        const encoded = yield* timed(Signer.signTransaction(bytes, { fields }));
        assert.deepStrictEqual([encoded.exit._tag, encoded.millis], ["Success", 0]);
        assert.lengthOf(http.bodies, 1);
        node.isUp = true;
        for (let time = 0; time < 2; time++) {
          const called = yield* timed(Signer.signTransaction(transfer, { fields }));
          assert.deepStrictEqual([called.exit._tag, called.millis], ["Success", 2_000]);
        }
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("a node that never said its chain: it fails", () => {
    const { layer } = mainnetOver({ isUp: false });
    return Effect.gen(function* () {
      const { exit } = yield* timed(
        Effect.flip(Signer.signTransaction(pay(bob.address), { fields })),
      );
      assert(Exit.isSuccess(exit));
      assert.strictEqual(exit.value._tag, "TransportError");
    }).pipe(Effect.provide(layer));
  });
});
