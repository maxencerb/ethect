import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { encodeErrorResult } from "viem";
import {
  Abi,
  type Address,
  Contract,
  Erc20,
  Erc721,
  Err,
  Ev,
  Fn,
  Revert,
  type _,
} from "../../src/index.ts";
import * as FakeReader from "../call/fakeReader.ts";
import * as CompiledVault from "../fixtures/contracts/Vault.ts";
import {
  Deposit,
  ExceededMaxDeposit,
  ExceededMaxWithdraw,
  InsufficientBalance,
  Token,
  Vault,
  Withdraw,
} from "./definitions.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const VAULT = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

const errorsOf = (fn: Fn.Any) => fn["~@ethect/core/Fn"].errors;

const deposit = Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
  inputs: [Abi.uint256, Abi.address],
  outputs: Abi.uint256,
  errors: [ExceededMaxDeposit],
});
const totalAssets = Fn.view("totalAssets", { outputs: Abi.uint256 });
const Small = Contract.make({
  deposit,
  totalAssets,
  Deposit,
  Withdraw,
  ExceededMaxDeposit,
  ExceededMaxWithdraw,
});

describe("Contract.make", () => {
  it("gives one record of its definitions, each under the key it is given", () => {
    assert.deepStrictEqual(Object.keys(Small), [
      "deposit",
      "totalAssets",
      "Deposit",
      "Withdraw",
      "ExceededMaxDeposit",
      "ExceededMaxWithdraw",
    ]);
    // an event and an error are the classes it was given
    assert.strictEqual(Small.Deposit, Deposit);
    assert.strictEqual(Small.ExceededMaxWithdraw, ExceededMaxWithdraw);
    // and there is nothing else: no part by kind, no `at`: it is given an address by a call
    for (const key of ["fn", "ev", "err", "at", "extend", "then"]) assert.isFalse(key in Small);
    assert.deepStrictEqual(Object.keys(Contract.make({})), []);
  });

  it("holds a definition named `__proto__` under that key, through each way to make a contract", () => {
    const named = Fn.view("__proto__", { outputs: Abi.uint256 });
    const Odd = Contract.make({ ["__proto__"]: named, totalAssets });
    for (const contract of [
      Odd,
      Contract.extend(Odd, { deposit }),
      Contract.rules(Odd, { totalAssets: { gas: 50_000n } }),
    ]) {
      assert.include(Object.keys(contract), "__proto__");
      assert.isTrue(Object.hasOwn(contract, "totalAssets"));
      assert.strictEqual(Object.getPrototypeOf(contract), Function.prototype);
    }
  });

  it("keeps each function as it is defined: its name, its signature, its selector", () => {
    assert.strictEqual(Small.deposit.name, "deposit");
    assert.strictEqual(Small.deposit.length, 2);
    assert.strictEqual(Small.deposit.signature, deposit.signature);
    assert.strictEqual(Small.deposit.selector, deposit.selector);
    assert.strictEqual(Small.deposit.mutability, "nonpayable");
    assert.deepStrictEqual(Small.deposit(1n, alice).args, [1n, alice]);
  });

  it.effect("binds no function to an address: the address is the call's", () =>
    Effect.gen(function* () {
      const call = { to: VAULT, data: Small.deposit(100n, alice) };
      assert.strictEqual(call.data.fn, Small.deposit);
      assert.deepStrictEqual(call.data.args, [100n, alice]);
      assert.isFalse(Effect.isEffect(Small.totalAssets()));
      // a read of it is made at the address of the call
      const reader = FakeReader.make(() => `0x${5n.toString(16).padStart(64, "0")}`);
      const read = Small(VAULT).totalAssets();
      assert.strictEqual(yield* reader.provide(read), 5n);
      assert.strictEqual(reader.requests[0]?.to, VAULT);
      assert.strictEqual(reader.requests[0]?.data, Small.totalAssets.selector);
    }),
  );

  it("makes its errors those of every function reached through it, each once", () => {
    // its own first, then the contract's
    assert.deepStrictEqual(errorsOf(Small.deposit), [ExceededMaxDeposit, ExceededMaxWithdraw]);
    assert.deepStrictEqual(errorsOf(Small.totalAssets), [ExceededMaxDeposit, ExceededMaxWithdraw]);
    // its data is of the function that has them
    assert.strictEqual(Small.totalAssets().fn, Small.totalAssets);
    // the functions it was given are left as they were
    assert.deepStrictEqual(errorsOf(deposit), [ExceededMaxDeposit]);
    assert.deepStrictEqual(errorsOf(totalAssets), []);
    assert.lengthOf(errorsOf(Vault.deposit), Object.values(Vault).filter(Err.isErr).length);
    assert.lengthOf(errorsOf(Token.name), Object.values(Token).filter(Err.isErr).length);
  });

  it("leaves out what is no definition: a class Err.make did not build is no error", () => {
    // the types refuse each of these
    const make = Contract.make as (
      definitions: object,
    ) => Contract.At<{ readonly [key: string]: Contract.Definition }>;
    const Odd = make({ totalAssets, ExceededMaxDeposit, Stray: class {}, poke: () => {}, one: 1 });
    assert.deepStrictEqual(Object.keys(Odd), ["totalAssets", "ExceededMaxDeposit"]);
    const read = Odd["totalAssets"];
    assert.isTrue(Fn.isFn(read));
    if (Fn.isFn(read)) assert.deepStrictEqual(errorsOf(read), [ExceededMaxDeposit]);
  });

  it.effect("decodes a revert of any of its functions as one of its errors", () =>
    Effect.gen(function* () {
      const data = encodeErrorResult({
        abi: CompiledVault.abi,
        errorName: "ERC4626ExceededMaxWithdraw",
        args: [alice, 5n, 0n],
      });
      const reverting = FakeReader.make(() =>
        Effect.fail(new Revert.Unknown({ selector: data.slice(0, 10) as never, data })),
      );
      // through the contract: the error is the contract's
      const typed = yield* Effect.flip(reverting.provide(Small(VAULT).totalAssets()));
      assert.instanceOf(typed, ExceededMaxWithdraw);
      // the function alone declares no error: the same data is data nothing reads
      const plain = yield* Effect.flip(reverting.provide(totalAssets().at(VAULT)));
      assert.instanceOf(plain, Revert.Unknown);
      // and an error of another contract is not one of this one's
      const other = encodeErrorResult({
        abi: CompiledVault.abi,
        errorName: "ERC20InsufficientBalance",
        args: [alice, 0n, 1n],
      });
      const foreign = FakeReader.make(() =>
        Effect.fail(new Revert.Unknown({ selector: other.slice(0, 10) as never, data: other })),
      );
      assert.instanceOf(
        yield* Effect.flip(foreign.provide(Small(VAULT).totalAssets())),
        Revert.Unknown,
      );
      assert.instanceOf(
        yield* Effect.flip(foreign.provide(Vault(VAULT).totalAssets())),
        InsufficientBalance,
      );
    }),
  );

  describe("a definition given under then", () => {
    // Under `then`, a definition would make the record thenable: `await` would call it.
    const then = Fn.view<[amount: _]>()("then", { inputs: [Abi.uint256], outputs: Abi.uint256 });

    it("is under its kind and its signature, and nothing is under then", () => {
      // oxlint-disable-next-line unicorn/no-thenable
      const Odd = Contract.make({ then, ExceededMaxDeposit });
      assert.deepStrictEqual(Object.keys(Odd), ["function then(uint256)", "ExceededMaxDeposit"]);
      assert.isFalse("then" in Odd);
      const placed = Odd["function then(uint256)"];
      assert.strictEqual(placed?.signature, "then(uint256)");
      // it is a function of the record: it fails with its errors
      assert.deepStrictEqual(placed && errorsOf(placed), [ExceededMaxDeposit]);
    });

    it("is under the signature of what it is, whatever its name", () => {
      const cases: ReadonlyArray<readonly [Contract.Definition, ReadonlyArray<string>]> = [
        // a function of another name
        [Erc20.transfer, ["function transfer(address,uint256)"]],
        // a name that several functions share: each of them
        [
          Erc721.safeTransferFrom,
          [
            "function safeTransferFrom(address,address,uint256)",
            "function safeTransferFrom(address,address,uint256,bytes)",
          ],
        ],
        // an event and an error, under theirs
        [Deposit, ["event Deposit(address,address,uint256,uint256)"]],
        [ExceededMaxDeposit, ["error ERC4626ExceededMaxDeposit(address,uint256,uint256)"]],
      ];
      for (const [definition, keys] of cases) {
        // oxlint-disable-next-line unicorn/no-thenable
        assert.deepStrictEqual(Object.keys(Contract.make({ then: definition })), keys);
      }
    });

    it("leaves the record no thenable: awaited, it is the record itself", async () => {
      // oxlint-disable-next-line unicorn/no-thenable
      const Odd = Contract.make({ then, deposit });
      assert.strictEqual(await Promise.resolve(Odd), Odd);
      assert.strictEqual(await Effect.runPromise(Effect.succeed(Odd)), Odd);
    });
  });
});

describe("Fn.isFn, Ev.isEv and Err.isErr", () => {
  const kinds = (definition: unknown) => [
    Fn.isFn(definition),
    Ev.isEv(definition),
    Err.isErr(definition),
  ];

  it("tell a function, an event and an error apart", () => {
    assert.deepStrictEqual(kinds(Erc20.transfer), [true, false, false]);
    assert.deepStrictEqual(kinds(Small.deposit), [true, false, false]);
    assert.deepStrictEqual(kinds(Erc20.Transfer), [false, true, false]);
    assert.deepStrictEqual(kinds(Deposit), [false, true, false]);
    assert.deepStrictEqual(kinds(ExceededMaxDeposit), [false, false, true]);
    // and those `Abi.parse` builds
    const Parsed = Abi.parse([
      "function pause()",
      "event Paused(address account)",
      "error EnforcedPause()",
    ]);
    assert.deepStrictEqual(kinds(Parsed.pause), [true, false, false]);
    assert.deepStrictEqual(kinds(Parsed.Paused), [false, true, false]);
    assert.deepStrictEqual(kinds(Parsed.EnforcedPause), [false, false, true]);
  });

  it("say a name that several functions share is none of them", () => {
    assert.deepStrictEqual(kinds(Erc721.safeTransferFrom), [false, false, false]);
    // each of its functions is one
    assert.isTrue(Fn.isFn(Erc721["safeTransferFrom(address,address,uint256)"]));
  });

  it("say what is no definition is none of them", () => {
    for (const nothing of [
      undefined,
      null,
      0,
      "transfer",
      {},
      { fn: Erc20.transfer, args: [] },
      () => {},
      class {},
      Erc20.transfer(alice, 1n),
    ]) {
      assert.deepStrictEqual(kinds(nothing), [false, false, false]);
    }
  });

  it("sort a record read from an ABI that is not as const", () => {
    const loaded: ReadonlyArray<unknown> = [
      { type: "function", name: "poke", stateMutability: "nonpayable", inputs: [], outputs: [] },
      { type: "event", name: "Poked", inputs: [] },
      { type: "error", name: "Stale", inputs: [] },
    ];
    const Loose = Abi.fromJson(loaded);
    const keys = (is: (definition: unknown) => boolean) =>
      Object.keys(Loose).filter((key) => is(Loose[key]));
    assert.deepStrictEqual(keys(Fn.isFn), ["poke"]);
    assert.deepStrictEqual(keys(Ev.isEv), ["Poked"]);
    assert.deepStrictEqual(keys(Err.isErr), ["Stale"]);
  });
});
