/** A message the owners of a Safe signed on chain, checked with the empty signature it has. */
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Signature } from "../../src/index.ts";
import * as Message from "../../src/crypto/Message.ts";
import { ok } from "../crypto/keys.ts";
import { anvil } from "../harness/anvil.ts";
import * as RealSafe from "../harness/safe.ts";

const message = "Sign in to Example";

anvil("A message signed on chain by a Safe", (it) => {
  it.effect('is one its "0x" signature proves, once the transaction is executed', () =>
    Effect.gen(function* () {
      const safe = yield* RealSafe.make;
      const claim = { address: safe.address, message, signature: "0x" } as const;
      assert.isFalse(yield* Signature.verifyMessage(claim));
      const { status } = yield* safe.approve(ok(Message.digest(message)));
      assert.strictEqual(status, "success");
      assert.isTrue(yield* Signature.verifyMessage(claim));
      // and it proves that message alone, for that account alone
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, message: "Another message" }));
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, address: safe.owner }));
    }),
  );
});
