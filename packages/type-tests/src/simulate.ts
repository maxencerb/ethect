/** `Tx.simulate`, as an application uses it before it asks for a signature. */
import {
  Abi,
  type AbiError,
  type Address,
  Err,
  Fn,
  type Hex,
  type Revert,
  type Signer,
  type Transport,
  Tx,
  type _,
} from "@ethect/core";
import { Effect } from "effect";
import { expectType, type Same } from "./assert.js";

declare const USDC: Address.Address;
declare const VAULT: Address.Address;
declare const user: Address.Address;
declare const typed: Hex.Hex;

class ExceededMaxDeposit extends Err.make("ERC4626ExceededMaxDeposit", {
  receiver: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}
class InsufficientAllowance extends Err.make("ERC20InsufficientAllowance", {
  spender: Abi.address,
  allowance: Abi.uint256,
  needed: Abi.uint256,
}) {}

const approve = Fn.nonpayable<[spender: _, value: _]>()("approve", {
  inputs: [Abi.address, Abi.uint256],
  outputs: Abi.bool,
  errors: [InsufficientAllowance],
});
const deposit = Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
  inputs: [Abi.uint256, Abi.address],
  outputs: Abi.uint256,
  errors: [ExceededMaxDeposit],
});
const burn = Fn.nonpayable<[value: _]>()("burn", { inputs: [Abi.uint256] });

/** What any simulation can fail with, beyond a call that reverts. */
type Failure = Tx.Unsupported | AbiError.AbiError | Transport.Error;
type Declared = InsufficientAllowance | ExceededMaxDeposit;

// --- who sends -------------------------------------------------------------------
// the account that would send, asked of the signer: the two lines before a wallet's prompt
export const checked = Effect.gen(function* () {
  const call = { to: VAULT, data: deposit(100n, user) };
  yield* Tx.simulate(call);
  return yield* Tx.send(call);
});
expectType<Same<Effect.Services<typeof checked>, Signer.Sender | Transport.Transport>>();
// options made elsewhere say in their type whether the sender is among them
export const later = (options: Tx.SimulateOptions & { readonly from: Address.Address }) =>
  Tx.simulate({ to: VAULT, data: deposit(100n, user) }, options);
expectType<Same<Effect.Services<ReturnType<typeof later>>, Transport.Transport>>();

// --- several calls --------------------------------------------------------------
const calls = [
  { to: USDC, data: approve(VAULT, 100n) },
  { to: VAULT, data: deposit(100n, user) },
] as const;
const simulation = Tx.simulate(calls, { from: user });
// the results are a tuple of what each call returns, and no signer is needed
expectType<Same<Effect.Success<typeof simulation>["results"], readonly [boolean, bigint]>>();
expectType<Same<Effect.Error<typeof simulation>, Tx.Reverted<Declared> | Failure>>();
expectType<Same<Effect.Services<typeof simulation>, Transport.Transport>>();
// the gas limits may not be there: only one method measures them
expectType<Same<Effect.Success<typeof simulation>["gas"], readonly [bigint, bigint] | undefined>>();

export const shares = Effect.gen(function* () {
  const {
    results: [approved, minted],
  } = yield* Tx.simulate(
    [
      { to: USDC, data: approve(VAULT, 100n) },
      { to: VAULT, data: deposit(100n, user) },
    ],
    {
      from: user,
    },
  );
  expectType<Same<typeof approved, boolean>>();
  expectType<Same<typeof minted, bigint>>();
  return minted;
});

// the gas of each call, for signing one before the call it depends on is mined
export const limits = Effect.gen(function* () {
  const { gas } = yield* Tx.simulate(calls, { from: user, method: "simulateV1" });
  // as many limits as calls: each is a bigint, with nothing to check
  const [approval, minted] = gas;
  expectType<Same<typeof approval | typeof minted, bigint>>();
  return approval + minted;
});

// --- one call, a raw call, a function that returns nothing ------------------------
const one = Tx.simulate({ to: VAULT, data: deposit(100n, user) });
expectType<Same<Effect.Success<typeof one>["results"], readonly [bigint]>>();
const mixed = Tx.simulate(
  [
    { to: USDC, data: burn(1n) },
    { to: user, data: typed, value: 1n },
  ],
  { from: user },
);
expectType<Same<Effect.Success<typeof mixed>["results"], readonly [void, Hex.Hex]>>();
expectType<Same<Effect.Error<typeof mixed>, Tx.Reverted<never> | Failure>>();
// calls whose number is not known
const many = Tx.simulate([user, user].map((to) => ({ to: USDC, data: approve(to, 1n) })));
expectType<Same<Effect.Success<typeof many>["results"], ReadonlyArray<boolean>>>();

// --- a revert -----------------------------------------------------------------------
export const max = Tx.simulate(calls, { from: user }).pipe(
  Effect.map(({ results }) => results[1]),
  Effect.catchTag("TxReverted", (error) => {
    expectType<Same<typeof error.reason, Declared | Revert.Revert | Tx.Unexplained>>();
    expectType<Same<typeof error.call, number | undefined>>();
    // the vault takes less: deposit what it takes
    return error.reason._tag === "ERC4626ExceededMaxDeposit"
      ? Effect.succeed(error.reason.max)
      : Effect.fail(error);
  }),
);
expectType<Same<Effect.Success<typeof max>, bigint>>();

// --- options ------------------------------------------------------------------------
export const withOptions = Tx.simulate(calls, {
  from: user,
  block: "finalized",
  stateOverride: { [user]: { balance: 10n ** 18n } },
  method: "override",
});
expectType<Same<NonNullable<Tx.SimulateOptions["method"]>, "override" | "simulateV1">>();
// @ts-expect-error there are two methods
export const unknownMethod = () => Tx.simulate(calls, { method: "trace" });
// @ts-expect-error a sender is a validated address, not any hex
export const notAnAddress = () => Tx.simulate(calls, { from: typed });
// @ts-expect-error what is simulated is calls, not functions
export const notCalls = () => Tx.simulate([approve]);
// @ts-expect-error data is no call: the address is the call's
export const notACall = () => Tx.simulate([approve(VAULT, 1n)]);

// --- what the calls give and take ---------------------------------------------------
const preview = Tx.preview(calls, { from: user, tokens: [USDC] });
expectType<Same<Effect.Success<typeof preview>["results"], readonly [boolean, bigint]>>();
expectType<Same<Effect.Success<typeof preview>["gas"], readonly [bigint, bigint]>>();
expectType<Same<Effect.Success<typeof preview>["changes"], ReadonlyArray<Tx.Change>>>();
expectType<Same<Effect.Success<typeof preview>["approvals"], ReadonlyArray<Tx.Approval>>>();
expectType<Same<Effect.Success<typeof preview>["unread"], ReadonlyArray<Tx.Unread>>>();
expectType<Same<Effect.Error<typeof preview>, Tx.Reverted<Declared> | Failure>>();
expectType<Same<Effect.Services<typeof preview>, Transport.Transport>>();

/** A line per change, as a page shows it before the user confirms. */
export const lines = Effect.gen(function* () {
  const { changes, approvals, unread } = yield* Tx.preview(calls, { from: user, metadata: true });
  expectType<Same<typeof changes, ReadonlyArray<Tx.Change.Described>>>();
  expectType<Same<typeof approvals, ReadonlyArray<Tx.Approval.Described>>>();
  return [
    ...changes.map((change) => {
      switch (change._tag) {
        case "Ether":
          return `${change.diff} wei`;
        case "Token":
          return `${change.diff} ${change.symbol ?? change.token} (${change.decimals ?? "?"})`;
        case "Nft":
          return `${change.symbol ?? change.token} #${change.id}: ${change.diff}`;
      }
    }),
    ...approvals.map((approval) => {
      switch (approval._tag) {
        case "Token":
          return `${approval.spender}: ${approval.amount} ${approval.symbol ?? approval.token}`;
        case "Nft":
          return `${approval.spender}: ${approval.symbol ?? approval.token} #${approval.id}`;
        case "All":
          return `${approval.spender}: all of ${approval.symbol ?? approval.token}`;
      }
    }),
    ...unread.map(({ token, id, spender }) => `not read: ${token} ${id ?? ""} ${spender ?? ""}`),
  ];
});
export const undescribed = Effect.map(preview, ({ changes }) =>
  // @ts-expect-error a symbol is there when it is asked for
  changes.map((change) => (change._tag === "Token" ? change.symbol : undefined)),
);
// @ts-expect-error one method of a node says it: there is none to choose
export const chosen = () => Tx.preview(calls, { method: "simulateV1" });
