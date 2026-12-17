/**
 * Writes: a call of a contract at an address is data, sent with `Tx.send`. Ether goes with a
 * payable call by `Tx.value`, piped before the verb; the options of a send are its second
 * argument or piped after it. The examples of the design "Calls as effects", in a program that
 * emits its declarations.
 */
import {
  Abi,
  type Address,
  Contract,
  Erc20,
  Erc4626,
  Err,
  Fn,
  type Signer,
  type Transport,
  Tx,
  type _,
} from "@ethect/core";
import type { Receipt } from "@ethect/core/rpc";
import { Effect } from "effect";
import { expectType, type Same } from "../assert.js";

declare const USDC: Address.Address;
declare const WETH: Address.Address;
declare const VAULT: Address.Address;
declare const me: Address.Address;
declare const friend: Address.Address;
declare const amount: bigint;
declare const save: (pending: Tx.Pending) => Effect.Effect<void>;

export const Weth = Contract.make({
  deposit: Fn.payable()("deposit", { inputs: [] }),
  withdraw: Fn.nonpayable<[wad: _]>()("withdraw", { inputs: [Abi.uint256] }),
});

// one call, several, with ether, kept for later, and ether alone
export const writes = Effect.gen(function* () {
  const usdc = Erc20(USDC);
  const vault = Erc4626(VAULT);

  // One call, one receipt.
  const receipt = yield* usdc.transfer(friend, amount).pipe(Tx.send);

  // Several calls: one signature when the signer can. A list of receipts.
  const receipts = yield* Tx.send([usdc.approve(VAULT, amount), vault.deposit(amount, me)]);

  // Ether goes with the call, before it is sent.
  const wrapped = yield* Weth(WETH)
    .deposit()
    .pipe(Tx.value(10n ** 18n), Tx.send);

  // A call can be kept and sent later, or put in a list.
  const refund = usdc.transfer(friend, amount);
  yield* Tx.send([refund, Weth(WETH).withdraw(10n ** 18n)]);

  // Ether alone has no function: the call is written out.
  yield* Tx.send({ to: friend, value: 10n ** 18n });
  expectType<Same<typeof receipt, Receipt.Receipt>>();
  expectType<Same<typeof receipts, ReadonlyArray<Receipt.Receipt>>>();
  expectType<Same<typeof wrapped, Receipt.Receipt>>();
  return { receipt, receipts, wrapped };
});

// every option of a send, as the second argument or piped
export const sendOptions = Effect.gen(function* () {
  const usdc = Erc20(USDC);
  const calls = [usdc.approve(VAULT, amount), Erc4626(VAULT).deposit(amount, me)] as const;

  // Every option, as the second argument,
  yield* Tx.send(calls, {
    batch: "atomic", // one signature, all or nothing
    from: me, // the sending account
    confirmations: 2,
    capabilities: { paymasterService: { url: "https://paymaster.example" } },
    fields: { maxFeePerGas: 30_000_000_000n }, // what is set is not estimated
  });

  // or piped: the same words.
  yield* Tx.send(calls).pipe(
    Tx.batch("atomic"),
    Tx.from(me),
    Tx.confirmations(2),
    Tx.capabilities({ paymasterService: { url: "https://paymaster.example" } }),
    Tx.fields({ maxFeePerGas: 30_000_000_000n }),
  );

  // One call, piped all the way.
  yield* usdc.transfer(friend, amount).pipe(Tx.send, Tx.confirmations("finalized"));

  // What the calls would do, without sending them.
  const simulation = yield* Tx.simulate(calls);
  return simulation;
});

// an option holds for every send inside what it is piped on
export const cautious = Effect.gen(function* () {
  yield* Erc20(USDC).approve(VAULT, amount).pipe(Tx.send);
  return yield* Erc4626(VAULT).deposit(amount, me).pipe(Tx.send);
}).pipe(Tx.confirmations("safe"), Tx.from(me));

// the steps of a send in the open: submit, keep what is pending, wait
export const steps = Effect.gen(function* () {
  const call = Erc20(USDC).transfer(friend, amount);

  // Signed and handed to the network: hashes, or a wallet's batch id.
  const pending = yield* call.pipe(Tx.submit);
  yield* save(pending); // survives a reload

  // The errors of the calls are given to the wait: a revert is read with them.
  return yield* Tx.wait(pending, { confirmations: "finalized", errors: Err.of([call]) });
});

// --- each exported on its own: none of them is `any` -------------------------------
/** What `Tx.send` gives for one call and for several, piped or not. */
export const sent = Erc20(USDC).transfer(friend, amount).pipe(Tx.send);
export const sentAll = Tx.send([Erc20(USDC).approve(VAULT, amount), Weth(WETH).deposit()]);
export const sentPiped = Tx.send(Weth(WETH).deposit().pipe(Tx.value(1n))).pipe(
  Tx.confirmations("finalized"),
);
type Sending<A> = Effect.Effect<A, Tx.Failure<never>, Signer.Sender | Transport.Transport>;
expectType<Same<typeof sent, Sending<Receipt.Receipt>>>();
expectType<Same<typeof sentAll, Sending<ReadonlyArray<Receipt.Receipt>>>>();
expectType<Same<typeof sentPiped, Sending<Receipt.Receipt>>>();
