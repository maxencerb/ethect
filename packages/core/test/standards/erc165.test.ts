import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, Call, Erc165, type Hex, Revert, RpcError } from "../../src/index.ts";
import * as FakeReader from "../call/fakeReader.ts";
import { word } from "../call/fakeNode.ts";

const NFT = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;
const ERC721 = "0x80ac58cd";

describe("Erc165.supports: what it asks, and what it reads of an answer", () => {
  it.effect("one call with no `to`: the code, then the contract and the id", () =>
    Effect.gen(function* () {
      const reader = FakeReader.make(() => word(1));
      const read = Erc165.supports(NFT, ERC721);
      assert.isTrue(yield* reader.provide(read.pipe(Call.block(7n))));
      assert.lengthOf(reader.requests, 1);
      const [{ to, data, block }] = reader.requests as [Call.Request];
      assert.isUndefined(to);
      assert.strictEqual(block, 7n);
      const args = `${NFT.slice(2).padStart(64, "0")}${"80ac58cd".padEnd(64, "0")}`;
      assert.isTrue(data.endsWith(args));
      // the code copies what comes after it from 138, its own length
      assert.strictEqual((data.length - 2 - args.length) / 2, 138);
    }),
  );

  it.effect("says no for a no, and nothing for what is no answer", () =>
    Effect.gen(function* () {
      const given = (answer: Hex.Hex) =>
        FakeReader.make(() => answer).provide(Erc165.supports(NFT, ERC721));
      assert.isFalse(yield* given(word(0)));
      // a node that runs no code without a `to`, one that cuts the answer, and one that makes it up
      for (const odd of ["0x", "0x01", word(2)] as const) {
        assert.strictEqual((yield* Effect.flip(given(odd)))._tag, "AbiError", odd);
      }
    }),
  );

  it.effect("fails as the node does: never `false`", () =>
    Effect.gen(function* () {
      const down = RpcError.fromWire({ code: -32005, message: "Too many requests" });
      const reverted = new Revert.Unknown({ selector: "0x", data: "0x" });
      for (const failure of [down, reverted]) {
        const reader = FakeReader.make(() => Effect.fail(failure));
        const error = yield* Effect.flip(reader.provide(Erc165.supports(NFT, ERC721)));
        assert.strictEqual(error._tag, failure._tag);
      }
    }),
  );

  it.effect("an id that is not four bytes, or an address that is none, is not asked", () =>
    Effect.gen(function* () {
      const reader = FakeReader.make(() => word(1));
      const odd: ReadonlyArray<readonly [Address.Address, Hex.Hex]> = [
        [NFT, "0x80ac58"],
        [NFT, "0x80ac58cd00"],
        ["0x1234" as Address.Address, ERC721],
      ];
      for (const [contract, id] of odd) {
        const error = yield* Effect.flip(reader.provide(Erc165.supports(contract, id)));
        assert.strictEqual(error._tag, "AbiError");
      }
      assert.lengthOf(reader.requests, 0);
    }),
  );
});
