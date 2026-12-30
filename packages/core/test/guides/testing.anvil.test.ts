import { NodeServices } from "@effect/platform-node";
import { assert, layer } from "@effect/vitest";
import { Effect, Fiber, Layer, type Scope } from "effect";
import {
  type Address,
  Block,
  type Call,
  Deploy,
  Erc20,
  type Signer,
  type Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil } from "../../src/rpc.ts";
import { AnvilNode, TestSigner } from "../../src/testing.ts";
import * as NftCode from "../fixtures/contracts/Nft.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { printed, programs } from "../harness/page.ts";

// `guides/testing` on a node, and what the reference pages say of a test. The test files of the pages
// are loaded as the pages have them: their tests are given to Vitest here.

const load = (page: string, files: ReadonlyArray<string>) =>
  programs(page, files).pipe(Effect.scoped, Effect.runPromise);

await load("guides/testing", ["app.ts", "app.anvil.test.ts"]);

const Node = AnvilNode.http().pipe(
  Layer.provideMerge(AnvilNode.layer({ reuse: true })),
  Layer.provide(NodeServices.layer),
);
const Unattended = TestSigner.layer({ unattended: true });

interface Guide {
  readonly tokenFor: (
    owner: Address.Address,
  ) => Effect.Effect<
    Pick<ReturnType<typeof Erc20>, "balanceOf">,
    unknown,
    Call.Reader | Signer.Sender | Signer.Signer | Transport.Transport
  >;
}

layer(Node, { buildPerTest: true, excludeTestServices: true })("guides/testing", (it) => {
  it.effect("the wallet can refuse a payment once the page has its account", () =>
    Effect.gen(function* () {
      const { refused } = yield* programs<{
        readonly refused: Effect.Effect<string, unknown, Transport.Transport | Scope.Scope>;
      }>("reference/testing/index", ["refuse.ts"]);
      assert.strictEqual(yield* refused, "refused");
    }),
  );

  it.effect("the wallet sends a batch from the account it gave the page", () =>
    Effect.gen(function* () {
      const { batch } = yield* programs<{
        readonly batch: (
          calls: ReadonlyArray<{ to: Address.Address; data: "0x" }>,
        ) => Effect.Effect<{ status: number }, unknown, Transport.Transport | Scope.Scope>;
      }>("reference/testing/test-wallet", ["batch.ts"]);
      const [, bob, carol] = TestSigner.accounts;
      const result = yield* batch([
        { to: bob, data: "0x" },
        { to: carol, data: "0x" },
      ]);
      assert.strictEqual(result.status, 200);
    }),
  );

  it.effect("script.ts: a wallet in a script, with no test runner", () =>
    Effect.gen(function* () {
      const lines = yield* printed("guides/testing", ["app.ts", "script.ts"]);
      assert.deepStrictEqual(lines, ["Thank you"]);
    }),
  );

  it.effect("token.ts: a contract of the reader, deployed by the test", () =>
    Effect.gen(function* () {
      const [alice, bob] = TestSigner.accounts;
      const { tokenFor } = yield* programs<Guide>("guides/testing", ["token.ts"], undefined, {
        Token: TokenCode.creation,
      });
      const token = yield* tokenFor(alice);
      assert.strictEqual(yield* token.balanceOf(alice), 5n);
      assert.strictEqual(yield* token.balanceOf(bob), 0n);
    }).pipe(Effect.provide(Unattended)),
  );
});

// --- What a test keeps ----------------------------------------------------------

/** Deploys a contract from the first account of a fresh node: at the address a test before got. */
const first = (bytecode: string) =>
  Deploy.parse(["constructor()"], bytecode)().pipe(
    Tx.send,
    Effect.flatMap(Deploy.deployed),
    Effect.provide(Unattended),
  );

// In order: the second test deploys another contract at the address the first one used.
layer(Node, { buildPerTest: true, excludeTestServices: true })("what a test keeps", (it) => {
  let address: Address.Address | undefined;
  it.effect("a token is read, and its symbol is kept for good", () =>
    Effect.gen(function* () {
      address = yield* first(TokenCode.creation);
      assert.strictEqual(yield* Erc20(address).symbol(), "TEST");
    }),
  );
  it.effect("another contract at that address, in the next test, reads its own", () =>
    Effect.gen(function* () {
      const nft = yield* first(NftCode.creation);
      // on the same address only when the test before ran
      if (address !== undefined) assert.strictEqual(nft, address);
      assert.strictEqual(yield* Erc20(nft).symbol(), "TNFT");
    }),
  );
  it.effect("a test that mines its own blocks asks for them often", () =>
    Effect.gen(function* () {
      const [, bob] = TestSigner.accounts;
      yield* Anvil.setAutomine(false);
      const pending = yield* Tx.submit({ to: bob, value: 1n });
      const waiting = yield* Effect.forkChild(Tx.wait(pending));
      yield* Anvil.mine(1);
      const [receipt] = yield* Fiber.join(waiting);
      assert.strictEqual(receipt?.status, "success");
    }).pipe(Effect.provide(Unattended), Effect.provideService(Block.Interval, "10 millis")),
  );
});
