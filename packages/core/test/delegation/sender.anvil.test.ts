import { assert } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Delegation, Signer, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { irreplaceable } from "../../src/signer/irreplaceable.ts";
import { simple7702 } from "../fixtures/delegates.ts";
import { anvil } from "../harness/anvil.ts";
import { Alice, alice } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";
import { delegateOf, deployed } from "./kit.ts";

/** A sender a program writes over an account of its node, and that knows nothing of delegations. */
const plain = Signer.Sender.of({
  accounts: Effect.succeed([alice.address]),
  capabilities: () => Effect.succeed({ atomic: "unsupported", unattended: true, all: {} }),
  submit: ({ calls, from, chainId }) =>
    Effect.map(
      Effect.orDie(
        Effect.forEach(calls, ({ to = null, data, value }) =>
          Eth.sendTransaction({ from, to, data, value }),
        ),
      ),
      (hashes) => ({ _tag: "Transactions", hashes, from, chainId }),
    ),
  replace: irreplaceable("it is a test"),
  status: () => Effect.die("it gives no handle"),
  signTransaction: () => Effect.die("it signs nothing"),
});
const Plain = Layer.merge(Alice, Layer.succeed(Signer.Sender)(plain));

anvil("a sender of a program that knows nothing of delegations", (it) => {
  it.effect("does not end Delegation.revoke well while the account still delegates", () =>
    Effect.gen(function* () {
      yield* deployed;
      yield* Delegation.set(simple7702.address).pipe(Effect.provide(Alice));
      const count = yield* Eth.getTransactionCount(alice.address, "latest");
      const error = yield* Effect.flip(Delegation.revoke);
      assert.instanceOf(error, Tx.Unsupported);
      assert.deepStrictEqual(error.reason, { _tag: "Signing" });
      assert.strictEqual(yield* Eth.getTransactionCount(alice.address, "latest"), count);
      assert.strictEqual(yield* delegateOf(alice.address), simple7702.address);
    }).pipe(Effect.provide(Plain), quickly),
  );
});
