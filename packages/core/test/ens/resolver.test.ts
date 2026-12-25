import { assert, describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { decodeFunctionData, encodeFunctionResult, parseAbi } from "viem";
import type { Address, Call } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import * as Names from "./names.ts";

// `Ens.resolver` over contracts a test writes: relays, and resolvers that say what they take.

const abi = parseAbi([
  "function findResolver(bytes name) view returns (address resolver, bytes32 node, uint256 offset)",
  "function getResolver(bytes name) view returns (address resolver, bool offchain)",
  "function supportsInterface(bytes4 id) view returns (bool)",
  "function multicall(bytes[] data) returns (bytes[])",
]);

const at = (place: number) => `0x${place.toString(16).padStart(40, "0")}` as Address.Address;

/** ERC-165, of `setText` by name and of `text` by node. */
const BY_NAME = "0xc7279f88";
const BY_NODE = "0x59d1d43c";

interface Contract {
  /** What it says is behind it. Absent: it has no such function, and reverts. */
  readonly behind?: { readonly resolver: Address.Address; readonly offchain?: boolean };
  readonly has: ReadonlyArray<string>;
  /** Whether it has the function: it does not say so by ERC-165. */
  readonly multicall?: boolean;
}

/** The names over a Universal Resolver that gives `at(1)`, and the contracts there are. */
const over = (contract: (address: Address.Address) => Contract) =>
  Names.make({
    answer: ({ to, data }: Call.Request) => {
      const { functionName, args } = decodeFunctionData({ abi, data });
      if (functionName === "findResolver")
        return encodeFunctionResult({
          abi,
          functionName,
          result: [at(1), `0x${"00".repeat(32)}`, 0n],
        });
      const { behind, has, multicall } = contract(to!);
      if (functionName === "multicall" && multicall)
        return encodeFunctionResult({ abi, functionName, result: [] });
      if (functionName === "supportsInterface")
        return encodeFunctionResult({ abi, functionName, result: has.includes(args[0]) });
      return behind === undefined || functionName !== "getResolver"
        ? Names.reverting({ abi: Names.universal, errorName: "Error", args: ["no function"] })
        : encodeFunctionResult({
            abi,
            functionName,
            result: [behind.resolver, behind.offchain ?? false],
          });
    },
  });

const resolverOf = (names: ReturnType<typeof over>) =>
  Effect.map(Effect.provide(Ens.resolver("alice.eth"), names.layer), Option.getOrNull);

describe("Ens.resolver", () => {
  it.effect("behind a relay, is the one the relay asks", () =>
    Effect.gen(function* () {
      const names = over((address) =>
        address === at(1) ? { behind: { resolver: at(2) }, has: [BY_NAME] } : { has: [BY_NODE] },
      );
      assert.deepStrictEqual(yield* resolverOf(names), {
        address: at(2),
        takes: "node",
        multicall: false,
      });
    }),
  );

  it.effect("a relay that asks a resolver of another chain is not followed there", () =>
    Effect.gen(function* () {
      const names = over(() => ({ behind: { resolver: at(2), offchain: true }, has: [] }));
      assert.deepStrictEqual(yield* resolverOf(names), {
        address: at(1),
        takes: "nothing",
        multicall: false,
      });
      assert.isFalse(names.requests.some(({ to }) => to === at(2)));
    }),
  );

  it.effect("a relay that names itself is followed four times", () =>
    Effect.gen(function* () {
      const names = over(() => ({ behind: { resolver: at(1) }, has: [] }));
      assert.deepStrictEqual(yield* resolverOf(names), {
        address: at(1),
        takes: "nothing",
        multicall: false,
      });
      // findResolver, then four reads of the first and of each it was sent to
      assert.strictEqual(names.requests.length, 1 + 4 * 5);
    }),
  );

  it.effect("one that takes a record both ways is written by name", () =>
    Effect.gen(function* () {
      const names = over(() => ({ has: [BY_NODE, BY_NAME] }));
      assert.deepStrictEqual(yield* resolverOf(names), {
        address: at(1),
        takes: "name",
        multicall: false,
      });
    }),
  );

  const calls = (has: ReadonlyArray<string>, multicall: boolean, changes: Ens.Changes) =>
    Effect.map(
      Effect.provide(Ens.records("alice.eth"), over(() => ({ has, multicall })).layer),
      (records) => records.set(changes).map(({ to, data }) => [to, data.fn.name, data.args.length]),
    );

  it.effect(
    "several records are one call of a resolver that takes them so, and else one each",
    () =>
      Effect.gen(function* () {
        const changes = { address: at(9), text: { url: "a", "com.github": "b" } };
        for (const by of [BY_NODE, BY_NAME]) {
          assert.deepStrictEqual(yield* calls([by], true, changes), [[at(1), "multicall", 1]]);
          // one record is its own call: no need of the other function
          assert.deepStrictEqual(yield* calls([by], true, { text: { url: "a" } }), [
            [at(1), "setText", 3],
          ]);
          assert.deepStrictEqual(yield* calls([by], true, {}), []);
        }
        assert.deepStrictEqual(yield* calls([BY_NODE], false, changes), [
          [at(1), "setAddr", 2],
          [at(1), "setText", 3],
          [at(1), "setText", 3],
        ]);
      }),
  );
});
