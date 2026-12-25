import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  type Abi as ViemAbi,
  type AbiEvent,
  type AbiFunction,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  encodeFunctionData,
  encodeFunctionResult,
  parseAbi,
  toEventSelector,
  toFunctionSelector,
  toFunctionSignature,
} from "viem";
import { Abi, type Address, Call, Err, Ev, Fn, type Hex } from "../../../src/index.ts";
import { definitionOf as errorOf } from "../../../src/contract/internal/error.ts";
import { definitionOf as eventOf } from "../../../src/contract/internal/event.ts";
import { fieldsOf, logOf } from "../../contract/logs.ts";
import { jsonAbis, signatureAbis } from "./abis.ts";
import { sample, samples, several } from "./sample.ts";
import { functionAt } from "./shape.ts";

const CONTRACT = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

type Declared = ReturnType<typeof Abi.fromJson<ReadonlyArray<unknown>>>;

/** The items of one kind that declare something. An anonymous event has no topic to be known by. */
const items = <Kind extends "function" | "event" | "error">(abi: ViemAbi, kind: Kind) =>
  abi.filter(
    (item): item is Extract<ViemAbi[number], { type: Kind }> =>
      item.type === kind && !(item.type === "event" && item.anonymous === true),
  );

const kinds = ["function", "event", "error"] as const;

/**
 * The keys of the items that declare something. One that several of a kind share is each of
 * their signatures, and the name too for functions. A name of two kinds, or `then`, is none of
 * theirs: each is under its kind and its signature.
 */
const keysOf = (abi: ViemAbi) => {
  const byKind = kinds.map((kind) => {
    const signatures = new Map<string, Set<string>>();
    for (const item of items(abi, kind)) {
      const signature = toFunctionSignature(item as never);
      signatures.set(item.name, (signatures.get(item.name) ?? new Set()).add(signature));
    }
    return [kind, signatures] as const;
  });
  const names = byKind.flatMap(([, signatures]) => [...signatures.keys()]);
  const clashing = (name: string) =>
    name === "then" || names.indexOf(name) !== names.lastIndexOf(name);
  return byKind.flatMap(([kind, signatures]) =>
    [...signatures].flatMap(([name, shared]) =>
      clashing(name)
        ? [...shared].map((signature) => `${kind} ${signature}`)
        : shared.size === 1
          ? [name]
          : [...(kind === "function" ? [name] : []), ...shared],
    ),
  );
};

/** The key of an item: its kind and its signature, its signature, or its name. */
const keyOf = (contract: Declared, kind: string, item: { readonly name: string }): string => {
  const signature = toFunctionSignature(item as never);
  const keys = [`${kind} ${signature}`, signature, item.name];
  return keys.find((key) => Object.hasOwn(contract, key)) ?? item.name;
};

/** A function of the contract, under its key. */
const functionOf = (contract: Declared, item: AbiFunction): Fn.Any =>
  functionAt(contract, keyOf(contract, "function", item));

/** What a call returns, as this library gives it: nothing, the one value, or several. */
const returned = (item: AbiFunction): unknown =>
  item.outputs.length === 0
    ? undefined
    : item.outputs.length === 1
      ? sample(item.outputs[0]!)
      : several(item.outputs);

/** The same, as viem takes it to encode: one value, or a list of them. */
const result = (item: AbiFunction): unknown =>
  item.outputs.length === 1 ? sample(item.outputs[0]!) : samples(item.outputs);

// What a node knows a definition by is what viem computes from the same item. Each contract is
// built from the ABI as it is shipped, and compared with what viem makes of `abi`.
const comparing = (name: string, contract: Declared, abi: ViemAbi) =>
  describe(name, () => {
    it("has each function, each event and each error under its name", () => {
      assert.sameMembers(Object.keys(contract), keysOf(abi));
    });

    it("gives each function the signature and the selector viem computes", () => {
      for (const item of items(abi, "function")) {
        const fn = functionOf(contract, item);
        assert.strictEqual(fn.name, item.name);
        assert.strictEqual(fn.signature, toFunctionSignature(item));
        assert.strictEqual(fn.selector, toFunctionSelector(item));
        assert.strictEqual(fn.mutability, item.stateMutability);
      }
    });

    it.effect("encodes the arguments of each function to the bytes viem gives", () =>
      Effect.gen(function* () {
        for (const item of items(abi, "function")) {
          const args = samples(item.inputs);
          const call = { to: CONTRACT, data: functionOf(contract, item)(...args) };
          const { data } = yield* Call.encode(call);
          assert.strictEqual(data, encodeFunctionData({ abi: [item], args } as never), item.name);
          // the name alone takes the same arguments, also when several functions share it
          const named = contract[item.name];
          if (named === undefined || Ev.isEv(named) || Err.isErr(named)) continue;
          assert.strictEqual(yield* Fn.encodeCall(named(...args)), data, item.name);
        }
      }),
    );

    it.effect("decodes what each function returns from the bytes viem encodes", () =>
      Effect.gen(function* () {
        for (const item of items(abi, "function")) {
          if (item.outputs.length === 0) continue;
          const data = encodeFunctionResult({ abi: [item], result: result(item) } as never);
          const value = yield* Fn.decodeOutput(functionOf(contract, item), data);
          assert.deepStrictEqual(value, returned(item), item.name);
        }
      }),
    );

    it("gives each event the topic viem hashes, and decodes the log viem encodes", () => {
      for (const item of items(abi, "event") as ReadonlyArray<AbiEvent>) {
        const event = contract[keyOf(contract, "event", item)];
        assert(Ev.isEv(event), item.name);
        assert.strictEqual(eventOf(event)?.signature, toFunctionSignature(item as never));
        assert.strictEqual(eventOf(event)?.topic, toEventSelector(item));
        // viem encodes by name: an event with a field that has none is compared by its topic alone
        if (item.inputs.some((input) => input.name === undefined || input.name === "")) continue;
        const args = Object.fromEntries(
          item.inputs.map((input, i) => [input.name, sample(input, i)]),
        );
        const stored = item.inputs.filter((input) => input.indexed !== true);
        const topics = encodeEventTopics({ abi: [item], args } as never) as ReadonlyArray<Hex.Hex>;
        const data = encodeAbiParameters(
          stored,
          stored.map((input) => args[input.name!]),
        );
        const [decoded] = Ev.decode(event, [logOf(CONTRACT, topics, data)]);
        assert.isDefined(decoded, item.name);
        for (const [index, input] of item.inputs.entries()) {
          // a topic holds the hash of what it cannot hold: the field is that hash
          const hashed = input.indexed === true && /^(string|bytes|tuple.*|.*\])$/.test(input.type);
          const expected = hashed
            ? topics[item.inputs.filter((one) => one.indexed).indexOf(input) + 1]
            : args[input.name!];
          assert.deepStrictEqual(
            fieldsOf(decoded!)[input.name!],
            expected,
            `${item.name} ${index}`,
          );
        }
      }
    });

    it("gives each error the selector viem hashes, and decodes the revert data viem encodes", () => {
      for (const item of items(abi, "error")) {
        const error = contract[keyOf(contract, "error", item)];
        assert(!Ev.isEv(error) && Err.isErr(error), item.name);
        assert.strictEqual(errorOf(error)?.signature, toFunctionSignature(item as never));
        assert.strictEqual(errorOf(error)?.selector, toFunctionSelector(item as never));
        const args = samples(item.inputs);
        const data = encodeErrorResult({ abi: [item], args } as never);
        const decoded = Err.decode([error], data);
        assert.instanceOf(decoded, error, item.name);
        for (const [index, input] of item.inputs.entries()) {
          const field = input.name === undefined || input.name === "" ? `arg${index}` : input.name;
          assert.deepStrictEqual(fieldsOf(decoded)[field], args[index], `${item.name} ${field}`);
        }
      }
    });
  });

describe("every JSON ABI abitype ships, against viem", () => {
  for (const [name, abi, readable] of jsonAbis) comparing(name, Abi.fromJson(abi), readable);
});

describe("every list of signatures abitype ships, against viem", () => {
  for (const [name, signatures, parsable] of signatureAbis) {
    comparing(name, Abi.parse(signatures as Array<string>), parseAbi(parsable) as ViemAbi);
  }
});
