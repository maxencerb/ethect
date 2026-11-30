import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { encodeErrorResult } from "viem";
import { Abi, type Address, Contract, Fn, Revert, type _ } from "../../src/index.ts";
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
  output: Abi.uint256,
  errors: [ExceededMaxDeposit],
});
const totalAssets = Fn.view()("totalAssets", { inputs: [], output: Abi.uint256 });
const Small = Contract.make({
  deposit,
  totalAssets,
  Deposit,
  Withdraw,
  ExceededMaxDeposit,
  ExceededMaxWithdraw,
});

describe("Contract.make", () => {
  it("sorts the entries of one record by what each is", () => {
    assert.deepStrictEqual(Object.keys(Small.fn), ["deposit", "totalAssets"]);
    assert.deepStrictEqual(Small.ev, { Deposit, Withdraw });
    assert.deepStrictEqual(Small.err, { ExceededMaxDeposit, ExceededMaxWithdraw });
    const empty = Contract.make({});
    assert.deepStrictEqual([empty.fn, empty.ev, empty.err, empty.at(VAULT)], [{}, {}, {}, {}]);
  });

  it("keeps each function as it is defined: its name, its signature, its selector", () => {
    assert.strictEqual(Small.fn.deposit.name, "deposit");
    assert.strictEqual(Small.fn.deposit.signature, deposit.signature);
    assert.strictEqual(Small.fn.deposit.selector, deposit.selector);
    assert.strictEqual(Small.fn.deposit.mutability, "nonpayable");
    assert.deepStrictEqual(Small.fn.deposit.at(VAULT)(1n, alice).args, [1n, alice]);
  });

  it("binds every function to an address", () => {
    const vault = Small.at(VAULT);
    assert.deepStrictEqual(Object.keys(vault), ["deposit", "totalAssets"]);
    const call = vault.deposit(100n, alice);
    assert.strictEqual(call.to, VAULT);
    assert.strictEqual(call.fn, Small.fn.deposit);
    assert.deepStrictEqual(call.args, [100n, alice]);
    assert.isTrue(Effect.isEffect(vault.totalAssets()));
  });

  it("makes its errors those of every function reached through it, each once", () => {
    // its own first, then the contract's
    assert.deepStrictEqual(errorsOf(Small.fn.deposit), [ExceededMaxDeposit, ExceededMaxWithdraw]);
    assert.deepStrictEqual(errorsOf(Small.fn.totalAssets), [
      ExceededMaxDeposit,
      ExceededMaxWithdraw,
    ]);
    assert.deepStrictEqual(
      errorsOf(Small.at(VAULT).totalAssets().fn!),
      errorsOf(Small.fn.totalAssets),
    );
    // the functions it was given are left as they were
    assert.deepStrictEqual(errorsOf(deposit), [ExceededMaxDeposit]);
    assert.deepStrictEqual(errorsOf(totalAssets), []);
    assert.lengthOf(errorsOf(Vault.fn.deposit), Object.keys(Vault.err).length);
    assert.lengthOf(errorsOf(Token.fn.name), Object.keys(Token.err).length);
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
      const typed = yield* Effect.flip(reverting.provide(Small.at(VAULT).totalAssets()));
      assert.instanceOf(typed, ExceededMaxWithdraw);
      // the function alone declares no error: the same data is data nothing reads
      const plain = yield* Effect.flip(reverting.provide(totalAssets.at(VAULT)()));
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
        yield* Effect.flip(foreign.provide(Small.at(VAULT).totalAssets())),
        Revert.Unknown,
      );
      assert.instanceOf(
        yield* Effect.flip(foreign.provide(Vault.at(VAULT).totalAssets())),
        InsufficientBalance,
      );
    }),
  );
});
