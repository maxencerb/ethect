import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import type { Address, Hash } from "../../src/index.ts";
import { RpcError, Transport } from "../../src/index.ts";
import * as Lookout from "../../src/internal/lookout.ts";

// Which signers of a transport a wait asks and tells: those of the account, on the chain it is on.

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const carol = `0x${"c0".repeat(20)}` as Address.Address;
const hashOf = (byte: string) => `0x${byte.repeat(32)}` as Hash.Hash;
const A = hashOf("aa");

/** A signer of an account on chain 1, that knows every hash and keeps what it hears. */
const signer = (account: Address.Address, nonce: number, kept: Hash.Hash) => {
  const told: Array<Hash.Hash> = [];
  const leave = Lookout.leave({
    account,
    chainId: 1,
    look: Effect.void,
    word: () => "here",
    at: () => [kept],
    quiet: Effect.void,
    over: ({ hash }) => {
      told.push(hash);
      return nonce;
    },
  });
  return { told, leave };
};

/** A transport given for no chain, whose node refuses to say it so many times. */
const refusing = (times: number) => {
  let asked = 0;
  return Transport.Transport.of({
    request: () =>
      Effect.suspend(() =>
        ++asked <= times
          ? Effect.fail(RpcError.fromWire({ code: -32005, message: "Too many requests" }))
          : Effect.succeed("0x1"),
      ),
  });
};

describe("lookout", () => {
  it.effect("a signer of another account at the same nonce is told nothing, nor asked", () =>
    Effect.gen(function* () {
      const [ofCarol, ofAlice] = [signer(carol, 7, hashOf("cc")), signer(alice, 5, hashOf("bb"))];
      yield* ofCarol.leave;
      const over = { hash: A, nonce: 5, became: "lost" } as const;
      assert.isUndefined(yield* Lookout.word(A, { from: alice, nonce: 5 }));
      assert.deepStrictEqual(yield* Lookout.keptAt(alice, 5), []);
      assert.isUndefined(yield* Lookout.tell(over, alice));
      yield* ofAlice.leave;
      assert.strictEqual(yield* Lookout.tell(over, alice), 5);
      assert.deepStrictEqual(yield* Lookout.keptAt(alice, 5), [hashOf("bb")]);
      assert.deepStrictEqual([ofCarol.told, ofAlice.told], [[], [A]]);
      // nobody said who sent it: both are told, and the hash says whose it is
      yield* Lookout.tell(over, undefined);
      assert.deepStrictEqual([ofCarol.told, ofAlice.told], [[A], [A, A]]);
    }).pipe(Effect.provideService(Transport.Transport, refusing(0))),
  );

  it.effect("a node that does not say its chain: nobody is asked, until it does", () =>
    Effect.gen(function* () {
      const { told, leave } = signer(alice, 5, hashOf("bb"));
      yield* leave;
      const over = { hash: A, nonce: 5, became: "mined" } as const;
      assert.isUndefined(yield* Lookout.word(A, { from: alice, nonce: 5 }));
      assert.isUndefined(yield* Lookout.tell(over, alice));
      assert.deepStrictEqual(told, []);
      assert.strictEqual(yield* Lookout.tell(over, alice), 5);
    }).pipe(Effect.provideService(Transport.Transport, refusing(2))),
  );
});
