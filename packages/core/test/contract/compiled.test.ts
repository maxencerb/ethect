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
import type { Contract } from "../../src/index.ts";
import { definitionOf as errorOf } from "../../src/contract/internal/error.ts";
import { definitionOf as eventOf } from "../../src/contract/internal/event.ts";
import { topicsOf } from "../../src/contract/internal/topics.ts";
import * as Compiled from "../fixtures/contracts/Nft.ts";
import * as CompiledProbe from "../fixtures/contracts/Probe.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import * as CompiledVault from "../fixtures/contracts/Vault.ts";
import { Nft, Probe, Token, Vault } from "./definitions.ts";

type Defined = Contract.Contract<Record<string, any>, Record<string, any>, Record<string, any>>;

const fixtures: ReadonlyArray<readonly [name: string, defined: Defined, abi: Abi]> = [
  ["Token", Token, CompiledToken.abi],
  ["Vault", Vault, CompiledVault.abi],
  ["Nft", Nft, Compiled.abi],
  ["Probe", Probe, CompiledProbe.abi],
];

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
    assert.sameMembers(
      Object.keys(defined.fn),
      compiled.map((item) => item.name),
    );
    for (const item of compiled) {
      const fn = defined.fn[item.name];
      assert.strictEqual(fn.name, item.name);
      assert.strictEqual(fn.signature, toFunctionSignature(item));
      assert.strictEqual(fn.selector, toFunctionSelector(item));
      assert.strictEqual(fn.mutability, item.stateMutability);
    }
  });

  it("has every event, with the topic viem hashes from its signature", () => {
    const compiled = items(abi, "event") as ReadonlyArray<AbiEvent>;
    assert.sameMembers(
      Object.keys(defined.ev),
      compiled.map((item) => item.name),
    );
    for (const item of compiled) {
      const event = defined.ev[item.name];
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
    assert.sameMembers(
      Object.keys(defined.err).map((key) => errorOf(defined.err[key])?.name),
      compiled.map((item) => item.name),
    );
    for (const error of Object.values(defined.err)) {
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
