/** Deposits, withdrawals and fees, as an application uses them: from the entry point of their own. */
import { type Address, Call, Chain, Erc20, Signer, Transport, Tx } from "@ethect/core";
import { base, ink, mainnet, mantle, optimism } from "@ethect/core/chains";
import { Deposit, Fee, GasPriceOracle, MintableErc20, Withdrawal } from "@ethect/core/op-stack";
import { type DateTime, Effect, Schema } from "effect";
import { expectType, type Same } from "./assert.js";

declare const user: Address.Address;
declare const token: Address.Address;
declare const withdrawal: Withdrawal.Withdrawal;

type Needs<E> = Effect.Services<E>;

// --- a deposit, from the chain it leaves to the one it arrives on ---
export const deposited = Effect.gen(function* () {
  const me = yield* Signer.address;
  const sent = yield* Deposit.ether(base, { to: me, value: 10n ** 16n }).pipe(
    Tx.send,
    Transport.on(mainnet),
  );
  return yield* Deposit.wait(Deposit.of(base, sent)).pipe(Transport.on(base));
});
expectType<Same<Needs<typeof deposited>, Signer.Signer | Signer.Sender | Transport.Chains>>();
expectType<
  Same<
    Extract<Effect.Error<typeof deposited>, { readonly _tag: `Deposit${string}` }>,
    Deposit.Missing | Deposit.Undelivered
  >
>();

// @ts-expect-error Ethereum settles on no other chain
Deposit.ether(mainnet, { to: user, value: 1n });
// @ts-expect-error Mantle has a token of its own for gas, and no `opStack`
Deposit.ether(mantle, { to: user, value: 1n });
expectType<Same<typeof ink, Chain.OpStack>>();
// @ts-expect-error a call needs its gas: nothing on the L1 can estimate it
Deposit.ether(base, { to: user, value: 1n, data: "0x12" });
// @ts-expect-error a token is two addresses, one on each chain
Deposit.erc20(base, { token, to: user, amount: 1n });

export const paired = Tx.send([
  Erc20(token).approve(base.opStack.l1StandardBridge, 5n),
  Deposit.erc20(base, { token, remoteToken: token, to: user, amount: 5n }),
]);

// --- a withdrawal, one step further each time ---
export const advance = (withdrawal: Withdrawal.Withdrawal) =>
  Effect.gen(function* () {
    const status = yield* Withdrawal.status(withdrawal).pipe(Transport.on(mainnet));
    switch (status._tag) {
      case "ReadyToProve": {
        const prove = yield* Withdrawal.prove(withdrawal, status.games).pipe(Transport.on(base));
        yield* Tx.send(prove).pipe(Transport.on(mainnet));
        return undefined;
      }
      case "ReadyToFinalize":
        yield* Tx.send(Withdrawal.finalize(withdrawal, status.proof)).pipe(Transport.on(mainnet));
        return undefined;
      case "WaitingToProve":
      case "ChallengePeriod":
        return status.until;
      case "Paused":
      case "Finalized":
        return undefined;
    }
  });
expectType<Same<Effect.Success<ReturnType<typeof advance>>, DateTime.Utc | undefined>>();
expectType<
  Same<
    Extract<Effect.Error<ReturnType<typeof advance>>, { readonly _tag: `Withdrawal${string}` }>,
    Withdrawal.NoGame | Withdrawal.Undone | Withdrawal.Unsupported
  >
>();

// the proof of one account
export const own = Withdrawal.status(withdrawal, { submitter: user });
expectType<Same<Effect.Success<typeof own>, Withdrawal.Status>>();
export const followed = Withdrawal.changes(withdrawal, { interval: "5 minutes", submitter: user });

// a withdrawal is data: a field of a row
export const Row = Schema.Struct({ user: Schema.String, withdrawal: Withdrawal.schema });
expectType<Same<(typeof Row)["Type"]["withdrawal"], Withdrawal.Withdrawal>>();

// --- fees, and the contracts among the reads of a program ---
export const fee = Fee.estimate(Erc20(token).transfer(user, 1n), { from: user });
expectType<Same<Effect.Success<typeof fee>, Fee.Estimate<readonly [Tx.EstimatedFields]>>>();
// one call has one set of fields, with nothing to check
export const limit = Effect.map(fee, ({ fields: [{ gas }] }): bigint => gas);
// what each call of a list can revert with, and the same shape as `Tx.estimate`
export const both = Fee.estimate([
  Erc20(token).transfer(user, 1n),
  Deposit.ether(base, { to: user, value: 1n }),
]);
expectType<Same<Effect.Success<typeof both>, Fee.Estimate>>();
type Refusal = Extract<Effect.Error<typeof both>, { readonly _tag: "TxReverted" }>["reason"];
expectType<Extract<Refusal, { readonly _tag: "OutOfGas" }> extends never ? false : true>();
expectType<Fee.Estimate extends Tx.Cost ? true : false>();
export const reads = Call.all({
  l1: GasPriceOracle.getL1Fee("0x12"),
  remote: MintableErc20(token).remoteToken(),
});
expectType<
  Same<Effect.Success<typeof reads>, { readonly l1: bigint; readonly remote: Address.Address }>
>();

// --- a chain of one's own ---
const { id, name, nativeCurrency, rpc, sourceId, opStack } = optimism;
export const mine = Chain.make({ id, name, nativeCurrency, rpc, sourceId, opStack });
expectType<Same<typeof mine, Chain.OpStack>>();
Deposit.ether(mine, { to: user, value: 1n });
void withdrawal;
