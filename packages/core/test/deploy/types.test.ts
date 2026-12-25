import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  Abi,
  type AbiError,
  type Address,
  type Call,
  Deploy,
  Err,
  type Hex,
  type Revert,
  type Transport,
  Tx,
  type _,
} from "../../src/index.ts";
import type { CheckedWithConstructor } from "../../src/abi/parse/types.ts";
import * as Treasury from "../fixtures/contracts/Treasury.ts";

declare const owner: Address.Address;
declare const salt: Hex.Hex;
// known when the program runs
const loaded: ReadonlyArray<unknown> = [];
declare const texts: ReadonlyArray<string>;

class CapIsZero extends Err.make("CapIsZero") {}

type Failure<T> = T extends Effect.Effect<any, infer E, any> ? E : never;
type Tags<T> =
  Extract<Failure<T>, { readonly _tag: "TxReverted" }> extends Tx.Reverted<infer E>
    ? Exclude<E, Revert.Revert> extends { readonly _tag: infer Tag }
      ? Tag
      : never
    : never;

const compiled = Deploy.fromJson(Treasury.abi, Treasury.creation);
const written = Deploy.parse(
  [
    "constructor(address owner, uint256 cap) payable",
    "error CapIsZero()",
    "function cap() view returns (uint256)",
  ],
  "0x6001",
);

describe("Deploy: the types", () => {
  it("takes the arguments of the constructor, by their names", () => {
    expectTypeOf(compiled).parameters.toEqualTypeOf<
      [name: string, owner: Address.Address, cap: bigint, most: Address.Address]
    >();
    expectTypeOf(written).parameters.toEqualTypeOf<[owner: Address.Address, cap: bigint]>();
    expectTypeOf(Deploy.make("0x6001")).toEqualTypeOf<Deploy.Deploy<readonly [], never>>();
    expectTypeOf(Deploy.make<[cap: _]>()("0x6001", { inputs: [Abi.uint256] }))
      .parameters //
      .toEqualTypeOf<[cap: bigint]>();
    // no constructor written: nothing to give
    expectTypeOf(Deploy.parse(["error Never()"], "0x6001")).parameters.toEqualTypeOf<[]>();
    expectTypeOf(Deploy.fromJson([] as const, "0x6001")).parameters.toEqualTypeOf<[]>();
    // an ABI known when the program runs takes anything
    expectTypeOf(Deploy.fromJson(loaded, "0x")).parameters.toEqualTypeOf<
      ReadonlyArray<unknown> extends infer P extends ReadonlyArray<unknown> ? [...P] : never
    >();
    assert.isTrue(true);
  });

  it("refuses what the constructor does not take", () => {
    const refused = () => [
      // @ts-expect-error the cap is a bigint
      written(owner, "100"),
      // @ts-expect-error there is no third argument
      written(owner, 1n, 2n),
      // @ts-expect-error a constructor that is not payable takes no ether
      Deploy.parse(["constructor()"], "0x6001")().pipe(Tx.value(1n)),
      // @ts-expect-error uint257 is no type
      Deploy.parse(["constructor(uint257 cap)"], "0x6001"),
      // @ts-expect-error a constructor returns nothing
      Deploy.parse(["constructor() returns (uint256)"], "0x6001"),
      // @ts-expect-error a contract by hand names as many arguments as it has
      Deploy.make<[a: _, b: _]>()("0x6001", { inputs: [Abi.uint256] }),
      // @ts-expect-error Property 'inputs' is missing: names are those of inputs
      Deploy.make<[a: _]>()("0x6001", { payable: true }),
      // @ts-expect-error Expected 2 arguments
      Deploy.make<[a: _]>()("0x6001"),
      // @ts-expect-error the address is known before only of a deterministic one
      Deploy.address(written(owner, 1n)),
      // @ts-expect-error a call to a contract deploys nothing
      Deploy.initCode({ to: owner, data: "0x" }),
    ];
    assert.isFunction(refused);
  });

  it("fails with the errors of the contract, and AlreadyDeployed when it is deterministic", () => {
    const programs = () => {
      const plain = written(owner, 1n);
      const there = plain.pipe(Tx.value(1n), Deploy.deterministic(salt));
      expectTypeOf(plain).toExtend<Call.Creation<InstanceType<Err.Any>, "payable">>();
      expectTypeOf(plain.pipe(Tx.value(1n))).toEqualTypeOf(plain);
      expectTypeOf(there.pipe(Tx.value(1n))).toEqualTypeOf(there);
      const sent = plain.pipe(Tx.send);
      const placed = there.pipe(Tx.send);
      expectTypeOf<Tags<typeof sent>>().toEqualTypeOf<"CapIsZero">();
      expectTypeOf<Tags<typeof placed>>().toEqualTypeOf<"CapIsZero" | "AlreadyDeployed">();
      // simulated: the code of the contract, or where it goes
      expectTypeOf(Tx.simulate(plain)).toExtend<Effect.Effect<Tx.Simulation<any>, unknown, any>>();
      expectTypeOf(Deploy.address(there)).toEqualTypeOf<
        Effect.Effect<Address.Address, AbiError.AbiError>
      >();
      expectTypeOf(Deploy.find(there)).toEqualTypeOf<
        Effect.Effect<
          Address.Address,
          Deploy.NotDeployed | AbiError.AbiError | Transport.Error,
          Transport.Transport
        >
      >();
    };
    assert.isFunction(programs);
  });

  it("one only known when the program runs goes through every verb", () => {
    const programs = () => {
      const loose = Deploy.fromJson(loaded, "0x6001")("Main", 1n);
      expectTypeOf(Deploy.parse(texts, "0x6001")(1n, "two")).toEqualTypeOf(loose);
      const there = loose.pipe(Tx.value(1n), Deploy.deterministic(salt));
      const pay = { to: owner, value: 1n };
      return [
        Tx.send(loose),
        loose.pipe(Tx.send, Effect.flatMap(Deploy.deployed)),
        Tx.send([pay, loose]),
        Tx.plan([pay, loose]),
        Tx.submit(loose),
        Tx.submit([pay, loose]),
        Tx.simulate(loose),
        Tx.simulate([pay, loose], { method: "simulateV1" }),
        Deploy.initCode(loose),
        there.pipe(Tx.send),
        Tx.send([pay, there]),
        Tx.plan(there),
        Tx.submit(there),
        Tx.simulate([there, pay]),
        Deploy.address(there),
        Deploy.find(there),
      ];
    };
    assert.isFunction(programs);
  });

  it("a function over deployments of any payability sends them", () => {
    const deploy = <E, M extends "payable" | "nonpayable">(deployment: Call.Creation<E, M>) =>
      deployment.pipe(Tx.send, Effect.flatMap(Deploy.deployed));
    const programs = () => {
      expectTypeOf<
        Tags<ReturnType<typeof deploy<CapIsZero, "payable">>>
      >().toEqualTypeOf<"CapIsZero">();
      return [deploy(written(owner, 1n)), deploy(Deploy.fromJson(loaded, "0x")())];
    };
    assert.isFunction(programs);
  });

  it("a word that does not follow a constructor is refused as one of a constructor", () => {
    const refused = () => {
      // @ts-expect-error Only payable follows the parameters of a constructor
      Deploy.parse(["constructor() internal"], "0x6001");
    };
    assert.isFunction(refused);
    expectTypeOf<
      CheckedWithConstructor<["constructor() internal"]>[0]
    >().toEqualTypeOf<"Only payable follows the parameters of a constructor">();
  });
});
