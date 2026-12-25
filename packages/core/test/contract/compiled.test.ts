import { assert, describe, it } from "@effect/vitest";
import { Result } from "effect";
import {
  type Abi,
  type AbiEvent,
  type AbiFunction,
  toEventSelector,
  toEventSignature,
  toFunctionSelector,
  toFunctionSignature,
} from "viem";
import { type Contract, Err, Ev, Fn } from "../../src/index.ts";
import { definitionOf as errorOf } from "../../src/contract/internal/error.ts";
import { definitionOf as eventOf } from "../../src/contract/internal/event.ts";
import { topicsOf } from "../../src/contract/internal/topics.ts";
import * as Compiled from "../fixtures/contracts/Nft.ts";
import * as CompiledProbe from "../fixtures/contracts/Probe.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import * as CompiledVault from "../fixtures/contracts/Vault.ts";
import * as CompiledWindow from "../fixtures/contracts/Window.ts";
import { Nft, Probe, Token, Vault, Window } from "./definitions.ts";

const fixtures: ReadonlyArray<readonly [name: string, defined: Contract.Any, abi: Abi]> = [
  ["Token", Token, CompiledToken.abi],
  ["Vault", Vault, CompiledVault.abi],
  ["Nft", Nft, Compiled.abi],
  ["Probe", Probe, CompiledProbe.abi],
  ["Window", Window, CompiledWindow.abi],
];

/** What a node knows a function, an event or an error by, as each says it. */
interface Known {
  readonly signature: string;
  readonly selector?: string;
  readonly topic?: string;
}

/** The definitions of one kind in a record, under their keys. */
const ofKind = <D>(
  defined: Contract.Any,
  is: (definition: unknown) => definition is D,
): Readonly<Record<string, D & Known>> =>
  Object.fromEntries(Object.entries(defined).filter(([, definition]) => is(definition))) as Record<
    string,
    D & Known
  >;

/** The items of one kind in a compiled ABI, by name. An overloaded name is left out: it is no single definition. */
const items = <Kind extends Abi[number]["type"]>(abi: Abi, kind: Kind) => {
  const named = abi.filter(
    (item): item is Extract<Abi[number], { type: Kind; name: string }> => item.type === kind,
  );
  return named.filter((item) => named.filter((other) => other.name === item.name).length === 1);
};

// A definition written by hand is the one the compiler gave: same name, same selector. What
// viem computes from the compiled ABI is what a node knows each definition by.
describe.each(fixtures)("the definitions of %s", (_, defined, abi) => {
  it("has every function of the compiled ABI, with its signature and its selector", () => {
    const compiled = items(abi, "function") as ReadonlyArray<AbiFunction>;
    const functions = ofKind(defined, Fn.isFn);
    assert.sameMembers(
      Object.keys(functions),
      compiled.map((item) => item.name),
    );
    for (const item of compiled) {
      const fn = functions[item.name];
      assert.strictEqual(fn?.name, item.name);
      assert.strictEqual(fn?.length, item.inputs.length);
      assert.strictEqual(fn?.signature, toFunctionSignature(item));
      assert.strictEqual(fn?.selector, toFunctionSelector(item));
      assert.strictEqual(fn?.mutability, item.stateMutability);
    }
  });

  it("has every event, with the topic viem hashes from its signature", () => {
    const compiled = items(abi, "event") as ReadonlyArray<AbiEvent>;
    const events = ofKind(defined, Ev.isEv);
    assert.sameMembers(
      Object.keys(events),
      compiled.map((item) => item.name),
    );
    for (const item of compiled) {
      const event = events[item.name]!;
      assert.strictEqual(event.signature, toEventSignature(item));
      assert.strictEqual(event.topic, toEventSelector(item));
      assert.deepStrictEqual(Result.getOrThrow(topicsOf(event)), [toEventSelector(item)]);
      assert.deepStrictEqual(
        eventOf(event)?.indexed.names,
        item.inputs.filter((input) => input.indexed).map((input) => input.name!),
      );
    }
  });

  it("has every error, with the selector viem hashes from its signature", () => {
    const compiled = items(abi, "error");
    const errors = Object.values(ofKind(defined, Err.isErr));
    assert.sameMembers(
      errors.map((error) => errorOf(error)?.name),
      compiled.map((item) => item.name),
    );
    for (const error of errors) {
      const item = compiled.find((candidate) => candidate.name === errorOf(error)?.name)!;
      // an error is called as a function is: by the first four bytes of the hash of its signature
      const asFunction = {
        ...item,
        type: "function",
        outputs: [],
        stateMutability: "view",
      } as const;
      assert.strictEqual(error.signature, toFunctionSignature(asFunction));
      assert.strictEqual(error.selector, toFunctionSelector(asFunction));
    }
  });
});
