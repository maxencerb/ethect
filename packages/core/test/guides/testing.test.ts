import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import type { Address, Call, Signer, Tx } from "../../src/index.ts";
import { Eip1193 } from "../../src/index.ts";
import { MockProvider, TestSigner } from "../../src/testing.ts";
import { programs } from "../harness/page.ts";

// The test files of `guides/testing`, taken from the page. Loading one gives its tests to Vitest:
// what passes here is what the page shows. The one of the fork needs a public node: it is not here.

const { tip } = await programs<{
  readonly tip: (
    to: Address.Address,
  ) => Effect.Effect<string, Tx.Failure<unknown>, Call.Reader | Signer.Sender | Signer.Signer>;
}>("guides/testing", [
  "app.ts",
  "balance.test.ts",
  "tip.test.ts",
  "visit.test.ts",
  "away.test.ts",
]).pipe(Effect.scoped, Effect.runPromise);

it.effect("the table: a node with no contract where a send fails", () => {
  const node = MockProvider.node({ outcome: () => Effect.succeed({ status: "reverted" }) });
  return Effect.gen(function* () {
    const error = yield* Effect.flip(tip(TestSigner.accounts[1]));
    assert.strictEqual(error._tag, "TxReverted");
  }).pipe(
    Effect.provide([
      TestSigner.layer({ unattended: true }),
      Eip1193.layer(MockProvider.make(node)),
    ]),
  );
});
