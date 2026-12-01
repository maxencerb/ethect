import { describe, expectTypeOf, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  Abi,
  type AbiError,
  Address,
  Call,
  Fn,
  type Hex,
  type Revert,
  type RpcError,
  type Transport,
  Tx,
  type _,
} from "../../../src/index.ts";
import {
  type ExceededMaxDeposit,
  type ExceededMaxWithdraw,
  type InsufficientAllowance,
  type InsufficientBalance,
  type InvalidReceiver,
  type InvalidSpender,
  Token,
  Vault,
} from "../../contract/definitions.ts";

const user = Address.zero;
const burn = Fn.nonpayable<[value: _]>()("burn", { inputs: [Abi.uint256] });
const usdc = Token.at(Address.zero);
const vault = Vault.at(Address.zero);

type TokenError = InsufficientBalance | InvalidReceiver | InsufficientAllowance | InvalidSpender;
type VaultError = TokenError | ExceededMaxDeposit | ExceededMaxWithdraw;
/** What any simulation can fail with, beyond a call that reverts. */
type Failure = Tx.Unsupported | AbiError.AbiError | Transport.Error;

// The assertions are checked by `vp check`: the effects built here are never run.
describe("types of Tx.simulate", () => {
  it("gives the results as a tuple of what each call returns, in order", () => {
    const simulation = Tx.simulate([usdc.approve(user, 1n), vault.deposit(1n, user)], {
      from: user,
    });
    expectTypeOf<Effect.Success<typeof simulation>["results"]>().toEqualTypeOf<
      readonly [boolean, bigint]
    >();
    // a view and a raw call, which returns bytes
    const mixed = Tx.simulate([usdc.balanceOf(user), Call.make({ to: user })]);
    expectTypeOf<Effect.Success<typeof mixed>["results"]>().toEqualTypeOf<
      readonly [bigint, Hex.Hex]
    >();
    // a function that returns nothing
    const nothing = Tx.simulate([burn.at(user)(1n), usdc.balanceOf(user)]);
    expectTypeOf<Effect.Success<typeof nothing>["results"]>().toEqualTypeOf<
      readonly [void, bigint]
    >();
  });

  it("gives one call as the tuple of itself", () => {
    const simulation = Tx.simulate(vault.deposit(1n, user));
    expectTypeOf<Effect.Success<typeof simulation>["results"]>().toEqualTypeOf<readonly [bigint]>();
  });

  it("gives calls whose number is not known as a list", () => {
    const transfers = [user, user].map((to) => usdc.transfer(to, 1n));
    const simulation = Tx.simulate(transfers);
    expectTypeOf<Effect.Success<typeof simulation>["results"]>().toEqualTypeOf<
      ReadonlyArray<boolean>
    >();
  });

  it("gives the gas limits as a list that may not be there, unless simulateV1 is named", () => {
    type Gas<T> = Effect.Success<T>["gas" & keyof Effect.Success<T>];
    const calls = [usdc.approve(user, 1n)] as const;
    // named: the node measures every call, and a program needs no check to read the limits
    const measured = Tx.simulate(calls, { from: user, method: "simulateV1" });
    expectTypeOf<Gas<typeof measured>>().toEqualTypeOf<ReadonlyArray<bigint>>();
    expectTypeOf<Effect.Success<typeof measured>>().toExtend<Tx.Simulation<typeof calls>>();
    const one = Tx.simulate(usdc.approve(user, 1n), { method: "simulateV1" });
    expectTypeOf<Gas<typeof one>>().toEqualTypeOf<ReadonlyArray<bigint>>();
    // not named, the other one, or one that is known only when the program runs: maybe none
    const unnamed = Tx.simulate(calls, { from: user });
    expectTypeOf<Gas<typeof unnamed>>().toEqualTypeOf<ReadonlyArray<bigint> | undefined>();
    const override = Tx.simulate(calls, { method: "override" });
    expectTypeOf<Gas<typeof override>>().toEqualTypeOf<ReadonlyArray<bigint> | undefined>();
    const either = (method: Tx.SimulateOptions["method"]) =>
      Tx.simulate(calls, method === undefined ? {} : { method });
    expectTypeOf<Gas<ReturnType<typeof either>>>().toEqualTypeOf<
      ReadonlyArray<bigint> | undefined
    >();
    expectTypeOf<Tx.Simulation<[]>["gas"]>().toEqualTypeOf<ReadonlyArray<bigint> | undefined>();
  });

  it("fails with the errors every call declares, and needs a transport only", () => {
    const simulation = Tx.simulate([usdc.approve(user, 1n), vault.deposit(1n, user)]);
    expectTypeOf(simulation).toEqualTypeOf<
      Effect.Effect<
        Tx.Simulation<readonly [Call.Call<boolean, TokenError>, Call.Call<bigint, VaultError>]>,
        Tx.Reverted<VaultError> | Failure,
        Transport.Transport
      >
    >();
    // a raw call declares no error
    const raw = Tx.simulate(Call.make({ to: user }));
    expectTypeOf<Effect.Error<typeof raw>>().toEqualTypeOf<Tx.Reverted<never> | Failure>();
  });

  it("gives the reason of a revert as one of those errors, or as a plain revert", () => {
    const handled = Tx.simulate([vault.deposit(1n, user)]).pipe(
      Effect.catchTag("TxReverted", (error) => {
        expectTypeOf(error.reason).toEqualTypeOf<VaultError | Revert.Revert>();
        expectTypeOf(error.call).toEqualTypeOf<number | undefined>();
        // what the node said of a call that failed and did not revert, when it said something
        expectTypeOf(error.cause).toEqualTypeOf<RpcError.RpcError | undefined>();
        return Effect.succeed(
          error.reason._tag === "ERC4626ExceededMaxDeposit" ? error.reason.max : 0n,
        );
      }),
    );
    expectTypeOf<Effect.Error<typeof handled>>().toEqualTypeOf<Failure>();
  });

  it("takes a sender, a block, a state and one of two methods", () => {
    expectTypeOf(Tx.simulate).toBeCallableWith([usdc.approve(user, 1n)], {
      from: user,
      block: "finalized",
      stateOverride: { [user]: { balance: 1n } },
      method: "override",
    });
    expectTypeOf<NonNullable<Tx.SimulateOptions["method"]>>().toEqualTypeOf<
      "override" | "simulateV1"
    >();
    const calls = [usdc.approve(user, 1n)] as const;
    // @ts-expect-error there are two methods
    void Tx.simulate(calls, { method: "trace" });
    // @ts-expect-error a sender is a validated address
    void Tx.simulate(calls, { from: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" });
    // @ts-expect-error what is simulated is calls
    void Tx.simulate([usdc.approve]);
  });
});
