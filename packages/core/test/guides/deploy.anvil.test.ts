import { readFile } from "node:fs/promises";
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Abi, type Address, Amount, Deploy, Hash, Signer, Transport } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import * as Fixture from "../fixtures/contracts/Savings.ts";
import { anvil } from "../harness/anvil.ts";
import { filesOf, programs } from "../harness/page.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";

// The files of `guides/deploy`, taken from the page. The compiler's artifact is the fixture's, whose
// source is the contract the page shows.

type Sending = Transport.Transport | Signer.Signer;

interface Guide {
  readonly open: (
    cap: bigint,
  ) => Effect.Effect<
    { readonly at: Address.Address; readonly cap: bigint },
    { readonly _tag: string; readonly reason?: { readonly _tag: string } },
    Sending
  >;
  readonly ensure: Effect.Effect<Address.Address, { readonly _tag: string }, Sending>;
  readonly openAndRaise: (salt: Hash.Hash) => Effect.Effect<Address.Address, unknown, Sending>;
  readonly funded: Effect.Effect<Parameters<typeof Deploy.deployed>[0], unknown, Sending>;
}

const guide = programs<Guide>(
  "guides/deploy",
  ["savings.ts", "open.ts", "everywhere.ts", "together.ts", "funded.ts"],
  undefined,
  { Savings: Fixture.creation },
);

const Savings = Abi.parse(["function cap() view returns (uint256)"]);

anvil("guides/deploy", (it) => {
  it.effect("the contract of the page is the one of the fixture", () =>
    Effect.promise(async () => {
      const source = new URL("../../contracts/test/Savings.sol", import.meta.url);
      assert.strictEqual(
        (await filesOf("guides/deploy")).get("Savings.sol"),
        await readFile(source, "utf8"),
      );
    }),
  );

  it.effect("deployed and read back, refused with its error, and paid", () =>
    Effect.gen(function* () {
      const { open, funded } = yield* guide;
      const { at, cap } = yield* open(1_000n);
      assert.strictEqual(cap, 1_000n);
      assert.notStrictEqual(yield* Eth.getCode(at), "0x");

      const refused = yield* Effect.flip(open(0n));
      assert.strictEqual(refused._tag, "TxReverted");
      assert.strictEqual(refused.reason?._tag, "CapIsZero");

      const paid = yield* Deploy.deployed(yield* funded);
      assert.strictEqual(yield* Eth.getBalance(paid), Amount.ether);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("deployed once, however often it is run, and not on a chain without the factory", () =>
    Effect.gen(function* () {
      const { ensure } = yield* guide;
      const [me] = yield* Eth.accounts();
      const factory = yield* Eth.getCode(Deploy.factory);
      yield* Anvil.setCode(Deploy.factory, "0x");
      const before = yield* Eth.getTransactionCount(me!);
      assert.strictEqual((yield* Effect.flip(ensure))._tag, "TxNoContract");
      assert.strictEqual(yield* Eth.getTransactionCount(me!), before);

      yield* Anvil.setCode(Deploy.factory, factory);
      const at = yield* ensure;
      const sent = yield* Eth.getTransactionCount(me!);
      assert.strictEqual(yield* ensure, at);
      assert.strictEqual(yield* Eth.getTransactionCount(me!), sent);

      // A run that finds nothing, and is beaten to it: no code there a moment ago.
      let asked = 0;
      const late = Effect.updateService(Transport.Transport, ({ request }) =>
        Transport.Transport.of({
          request: (method, params) =>
            method === "eth_getCode" && asked++ === 0
              ? Effect.succeed("0x")
              : request(method, params),
        }),
      );
      assert.strictEqual(yield* ensure.pipe(late), at);
      assert.isAbove(asked, 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("one signature for the deployment and the call that uses it", () =>
    Effect.gen(function* () {
      const { openAndRaise } = yield* guide;
      const [me] = yield* Eth.accounts();
      const wallet = yield* TestWallet.make({ accounts: [me!], permitted: true });
      const at = yield* openAndRaise(Hash.keccak256Utf8("savings v1")).pipe(
        Effect.provide(Signer.wallet(wallet.provider)),
      );
      assert.strictEqual(yield* Savings(at).cap(), 2_000n);
    }).pipe(quickly),
  );
});
