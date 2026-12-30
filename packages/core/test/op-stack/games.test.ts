import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Abi, type Address, type Hex } from "../../src/index.ts";
import { latestOf } from "../../src/op-stack/withdrawal/games.ts";
import * as FakeNode from "../call/fakeNode.ts";

const factory = "0x00000000000000000000000000000000000000fa" as Address.Address;

/** What `findLatestGames` returns: `count` games, the newest first. */
const games = (count: number) =>
  Abi.encode(
    Abi.array(
      Abi.struct({
        index: Abi.uint256,
        metadata: Abi.bytes32,
        timestamp: Abi.uint64,
        rootClaim: Abi.bytes32,
        extraData: Abi.bytes,
      }),
    ),
    Array.from({ length: count }, (_, back) => ({
      index: BigInt(count - 1 - back),
      metadata: `0x${"00".repeat(31)}01` as Hex.Hex,
      timestamp: 1n,
      rootClaim: `0x${"00".repeat(32)}` as Hex.Hex,
      extraData: "0x" as Hex.Hex,
    })),
  );

describe("the latest games of a type", () => {
  it.effect("are as many as were asked for, at most", () =>
    Effect.gen(function* () {
      const answer = yield* games(50);
      const node = FakeNode.make({ contract: () => answer });
      const latest = yield* latestOf(factory, 0, 49n, 20).pipe(node.provide);
      assert.deepStrictEqual(
        latest.map(({ index }) => index),
        Array.from({ length: 20 }, (_, back) => BigInt(49 - back)),
      );
    }),
  );
});
