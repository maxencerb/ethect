import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { decodeFunctionData, encodeFunctionResult, parseAbi } from "viem";
import { type Address, Call, type Hex, TransportError } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import * as FakeHttp from "./fakeHttp.ts";
import * as Names from "./names.ts";

// `Ens.resolver` over contracts a test writes: relays, and resolvers that say what they take.

const abi = parseAbi([
  "function findResolver(bytes name) view returns (address resolver, bytes32 node, uint256 offset)",
  "function getResolver(bytes name) view returns (address resolver, bool offchain)",
  "function supportsInterface(bytes4 id) view returns (bool)",
  "function multicall(bytes[] data) returns (bytes[])",
  "function setText(bytes32 node, string key, string value)",
  "function setAddr(bytes32 node, address owner)",
]);

const at = (place: number) => `0x${place.toString(16).padStart(40, "0")}` as Address.Address;

/** ERC-165, of `setText` by name and of `text` by node. */
const BY_NAME = "0xc7279f88";
const BY_NODE = "0x59d1d43c";
/** ENSIP-10: it answers for the names under those it was given to. */
const WILDCARD = "0x9061b923";

interface Contract {
  /** What it says is behind it. Absent: it has no such function, and reverts. */
  readonly behind?: { readonly resolver: Address.Address; readonly offchain?: boolean };
  readonly has: ReadonlyArray<string>;
  /** Whether it has the function: it does not say so by ERC-165. */
  readonly multicall?: boolean;
  /** What it answers to a record written, which a test of `Ens.canWrite` runs. */
  readonly written?: ReturnType<typeof Names.reverting> | Hex.Hex;
}

/**
 * The names over a Universal Resolver that gives `at(1)`, and the contracts there are. With an
 * `offset`, that is the resolver of a parent of the name.
 */
const over = (
  contract: (address: Address.Address) => Contract,
  offset = 0n,
  reader?: Parameters<typeof Names.make>[0]["over"],
) =>
  Names.make({
    ...(reader && { over: reader }),
    answer: ({ to, data }: Call.Request) => {
      const { functionName, args } = decodeFunctionData({ abi, data });
      if (functionName === "findResolver")
        return encodeFunctionResult({
          abi,
          functionName,
          result: [at(1), `0x${"00".repeat(32)}`, offset],
        });
      const { behind, has, multicall, written = "0x" } = contract(to!);
      if (functionName === "setText" || functionName === "setAddr") return written;
      if (functionName === "multicall" && multicall && args[0].length > 0) return written;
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

  it.effect("of a parent, is the name's when it answers for the names under it, else none", () =>
    Effect.gen(function* () {
      const of = (has: ReadonlyArray<string>) => over(() => ({ has, multicall: true }), 6n);
      // a record written there would be read by nobody
      assert.isNull(yield* resolverOf(of([BY_NODE])));
      assert.isNull(yield* resolverOf(of([BY_NAME])));
      const parents = yield* resolverOf(of([BY_NAME, WILDCARD]));
      assert.deepStrictEqual(parents, { address: at(1), takes: "name", multicall: true });
      // a relay answers for every name: the one behind it is the one it gives
      const behind = over(
        (address) =>
          address === at(1)
            ? { behind: { resolver: at(2) }, has: [WILDCARD] }
            : { has: [BY_NODE], multicall: true },
        6n,
      );
      assert.strictEqual((yield* resolverOf(behind))?.address, at(2));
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

describe("Ens.canWrite", () => {
  const account = at(9);
  const may = (names: ReturnType<typeof over>) =>
    Effect.provide(Ens.canWrite("alice.eth", account), names.layer);

  it.effect("runs the calls as the account, alone and at the latest block, whatever is piped", () =>
    Effect.gen(function* () {
      const empty = encodeFunctionResult({ abi, functionName: "multicall", result: [] });
      for (const multicall of [true, false]) {
        const names = over(() => ({
          has: [BY_NODE],
          multicall,
          written: multicall ? empty : "0x",
        }));
        assert.isTrue(yield* may(names).pipe(Call.block(1n), Call.from(at(7))));
        const tried = names.requests.filter(({ from }) => from !== undefined);
        // one from before 2020 is asked for each record
        assert.lengthOf(tried, multicall ? 1 : 2);
        for (const { to, from, block, batch } of tried)
          assert.deepStrictEqual([to, from, block, batch], [at(1), account, "latest", false]);
      }
    }),
  );

  it.effect("is false where the resolver would take a record that no lookup reads", () =>
    Effect.gen(function* () {
      const written = encodeFunctionResult({ abi, functionName: "multicall", result: [] });
      const names = over(() => ({ has: [BY_NODE], multicall: true, written }), 6n);
      assert.isFalse(yield* may(names));
      const error = yield* Effect.flip(Effect.provide(Ens.records("alice.eth"), names.layer));
      assert.strictEqual(error.message, "alice.eth has no resolver: it has to be given one first");
    }),
  );

  it.effect("a resolver that would ask a server for a record is a no, and none is asked", () =>
    Effect.gen(function* () {
      const written = Names.reverting({
        abi: Names.universal,
        errorName: "OffchainLookup",
        args: [at(1), ["https://gateway.example"], "0x", "0x00000000", "0x"],
      });
      // the servers of this test fail it when they are asked
      const contract = () => ({ has: [BY_NODE], multicall: true, written });
      assert.isFalse(yield* may(over(contract)));
      // nor by a reader of the program that follows lookups
      const follows = Call.ccipRead().pipe(Layer.provide(FakeHttp.none.layer));
      const below = over(contract, 0n, (reader) => Layer.provide(follows, reader));
      assert.isFalse(yield* may(below));
    }),
  );

  it.effect("a node that does not answer is no no: it fails", () =>
    Effect.gen(function* () {
      const down = new TransportError.TransportError({
        reason: { _tag: "Timeout" },
        message: "No answer",
      });
      const names = over(() => ({
        has: [BY_NODE],
        multicall: true,
        written: Effect.fail(down) as never,
      }));
      assert.strictEqual(yield* Effect.flip(may(names)), down);
    }),
  );

  it.effect("a mistyped name fails, and nothing is asked", () =>
    Effect.gen(function* () {
      const names = over(() => ({ has: [] }));
      const error = yield* Ens.canWrite("0x1234", account).pipe(
        Effect.provide(names.layer),
        Effect.flip,
      );
      assert.strictEqual((error as Ens.Error).reason._tag, "InvalidName");
      assert.lengthOf(names.requests, 0);
    }),
  );
});
