/** Sending, as an application writes it against the built package: the four functions of `Tx`. */
import {
  Abi,
  type Address,
  type Blob,
  Contract,
  Erc20,
  Err,
  Fn,
  type Hash,
  type Revert,
  type RpcError,
  Signer,
  Transport,
  type TransportError,
  Tx,
  type _,
} from "@ethect/core";
import { type SmartAccount, UserOperation } from "@ethect/core/erc4337";
import type { Receipt } from "@ethect/core/rpc";
import { Safe } from "@ethect/core/safe";
import { Effect, type Option } from "effect";
import { expectType, type Same } from "./assert.js";

declare const USDC: Address.Address;
declare const VAULT: Address.Address;
declare const me: Address.Address;
declare const hash: Hash.Hash;
declare const account: SmartAccount.SmartAccount;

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

const Token = Contract.make({
  approve: Fn.nonpayable<[spender: _, amount: _]>()("approve", {
    inputs: [Abi.address, Abi.uint256],
    outputs: Abi.bool,
  }),
  InsufficientAllowance,
});
const Vault = Contract.make({
  deposit: Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
    inputs: [Abi.uint256, Abi.address],
    outputs: Abi.uint256,
  }),
  ExceededMaxDeposit,
});

const approve = { to: USDC, data: Token.approve(VAULT, 100n) };
const deposit = { to: VAULT, data: Vault.deposit(100n, me) };
const calls = [approve, deposit] as const;

type Env = Signer.Sender | Transport.Transport;
type Node = RpcError.RpcError | TransportError.TransportError;
type Declared = InsufficientAllowance | ExceededMaxDeposit;

// --- send -------------------------------------------------------------------------------------
// one call in, one receipt out: an array in, an array out
export const one = Tx.send(deposit);
expectType<Same<typeof one, Effect.Effect<Receipt.Receipt, Tx.Failure<ExceededMaxDeposit>, Env>>>();
export const several = Tx.send(calls);
expectType<
  Same<typeof several, Effect.Effect<ReadonlyArray<Receipt.Receipt>, Tx.Failure<Declared>, Env>>
>();
// a raw call declares no error: its revert is a plain one
export const ether = Tx.send({ to: me, value: 1n });
expectType<Same<Effect.Error<typeof ether>, Tx.Failure<never>>>();
// a value goes with a payable function or raw bytes, never with a function that is not payable
declare const bytes: Hash.Hash;
export const rawPaid = Tx.send({ to: VAULT, data: bytes, value: 1n });
// @ts-expect-error `deposit` is not payable: it takes no value
Tx.send({ to: VAULT, data: Vault.deposit(100n, me), value: 1n });
// @ts-expect-error data is no call: the address is the call's
Tx.send(Vault.deposit(100n, me));

// a function that only reads: its call is an effect, and is run
declare const token: Address.Address;
export const balance = Erc20(token).balanceOf(me);
// @ts-expect-error This call only reads: run it with yield*, or give it to Tx.simulate
Tx.send(balance);
// @ts-expect-error in a list too
Tx.plan([deposit, balance]);
// a verb of one's own reads what is piped around it
const said = Effect.map(Tx.Options, ({ maxGasPrice }) => maxGasPrice).pipe(Tx.maxGasPrice(7n));
Tx.send(deposit, { maxFee: 7n }).pipe(Tx.maxFee(8n));
expectType<Same<typeof said, Effect.Effect<bigint | undefined>>>();

// a function of one's own over any call that can be sent
export const sendAny = <const C extends Tx.Sendable>(call: C) =>
  Tx.send(call).pipe(Effect.map(({ transactionHash }) => transactionHash));
export const sentAny = sendAny(deposit);
expectType<Same<Effect.Error<typeof sentAny>, Tx.Failure<ExceededMaxDeposit>>>();

// everything a send can fail with, each told apart by its tag
expectType<
  Same<
    Tx.Failure<Declared>,
    | Signer.Rejected
    | Tx.Reverted<Declared>
    | Tx.Dropped
    | Tx.Lost
    | Tx.Unsupported
    | Tx.NoContract
    | Tx.Partial
    | Abi.Error
    | Signer.Error
    | Node
  >
>();

// the vault's own error, typed, out of the failure of the whole send
export const handled = several.pipe(
  Effect.catchTag("SignerRejected", () => Effect.succeed([])),
  Effect.catchTag("TxReverted", (error) => {
    expectType<Same<typeof error.reason, Declared | Revert.Revert | Tx.Unexplained>>();
    expectType<Same<typeof error.call, number | undefined>>();
    return error.reason._tag === "ERC4626ExceededMaxDeposit"
      ? Effect.succeed(error.reason.max)
      : Effect.fail(error.reason);
  }),
);
type Left = Effect.Error<typeof handled>;
expectType<Same<Extract<Left, { readonly _tag: "SignerRejected" | "TxReverted" }>, never>>();
expectType<Same<Extract<Left, { readonly _tag: "TxDropped" }>, Tx.Dropped>>();
expectType<Same<Extract<Left, { readonly _tag: "TxLost" }>, Tx.Lost>>();

export const options = Tx.send(calls, {
  batch: "atomic",
  from: me,
  confirmations: "finalized",
  capabilities: { paymasterService: { url: "https://paymaster.example", optional: true } },
  fields: [{ gas: 60_000n }, { gas: 200_000n, maxFeePerGas: 1n }],
});
// or piped: the same words, and the argument wins
export const piped = Tx.send(calls, { confirmations: 2 }).pipe(
  Tx.batch("atomic"),
  Tx.from(me),
  Tx.confirmations("finalized"),
  Tx.capabilities({ paymasterService: { url: "https://paymaster.example", optional: true } }),
  Tx.fields([{ gas: 60_000n }, { gas: 200_000n, maxFeePerGas: 1n }]),
  Tx.timeout("2 minutes"),
);
expectType<Same<typeof piped, typeof options>>();
// a limit adds no error of its own: what it fails with is a failure of a send
export const within = Tx.send(calls, { timeout: "2 minutes" });
expectType<Same<typeof within, typeof options>>();
// @ts-expect-error a limit is a duration
Tx.send(calls, { timeout: "soon" });
// @ts-expect-error an id names one signature, and a send may take several
Tx.send(calls, { id: "0x01" });
// @ts-expect-error calls go together when the signer can, as one, or never
Tx.send(calls, { batch: "always" });
// @ts-expect-error a nonce is a number
Tx.send(deposit, { fields: { nonce: 1n } });
// @ts-expect-error a nonce is a number, piped too
Tx.fields({ nonce: 1n });

// what a node refuses to send is a reason of the signer, the same for a wallet and for a key
export const refused = one.pipe(
  Effect.catchTag("SignerError", (error) => {
    switch (error.reason._tag) {
      case "InsufficientFunds":
      case "FeeTooLow":
      case "GasTooLow":
      case "AlreadyKnown":
      case "ReplacementUnderpriced":
      case "RequestPending":
      case "Unsupported":
        return Effect.succeed(error.message);
      default:
        return Effect.fail(error);
    }
  }),
);
// @ts-expect-error a reason that does not exist
export const misspelt = (error: Signer.Error) => error.reason._tag === "InsufficientFund";

// --- estimate: what calls cost, before they are sent -------------------------------------------
export const cost = Tx.estimate(calls, { from: me, fields: { maxPriorityFeePerGas: 1n } });
// a node is enough, and it reads a revert as a send does
expectType<
  Same<
    typeof cost,
    Effect.Effect<
      Tx.Cost,
      Tx.Reverted<Declared> | Tx.Unsupported | Signer.Error | Abi.Error | Node,
      Transport.Transport
    >
  >
>();
expectType<Same<Effect.Success<typeof cost>["fee"], bigint>>();
// its fields are those of a send, given back with no cast
export const bounded = Effect.flatMap(cost, ({ fields }) => Tx.send(calls, { fields }));
expectType<Same<Effect.Error<typeof bounded>, Tx.Failure<Declared>>>();
// piped, for one call, from the account said around it
export const costPiped = Token(USDC).approve(VAULT, 1n).pipe(Tx.estimate, Tx.from(me));
expectType<
  Same<
    Extract<Effect.Error<typeof costPiped>, { readonly _tag: "TxReverted" }>,
    Tx.Reverted<InsufficientAllowance>
  >
>();
// one call has one set of fields, and its gas limit is there: nothing to assert
export const limit = Effect.map(costPiped, ({ fields: [{ gas }] }) => gas);
expectType<Same<Effect.Success<typeof limit>, bigint>>();
// several have a set each. A label takes the cost of either
export const limits = Effect.map(cost, ({ fields }) => fields.map(({ gas }) => gas));
expectType<Same<Effect.Success<typeof limits>, Array<bigint>>>();
export const label = ({ fee }: Tx.Cost) => `${fee} wei`;
export const labels = [Effect.map(cost, label), Effect.map(costPiped, label)];
// @ts-expect-error it sends nothing: there is no depth to wait for
Tx.estimate(calls, { confirmations: 2 });
// @ts-expect-error `deposit` is not payable: it takes no value
Tx.estimate({ to: VAULT, data: Vault.deposit(100n, me), value: 1n });

// --- plan, submit, wait: the same send, with its steps in the open -----------------------------
export const flow = Effect.gen(function* () {
  const steps = yield* Tx.plan(calls);
  expectType<Same<typeof steps, ReadonlyArray<Tx.Step<Declared>>>>();
  const receipts: Array<Receipt.Receipt> = [];
  for (const step of steps) {
    // what a button shows: the calls of the signature, and who signs them where
    expectType<Same<typeof step.atomic, boolean>>();
    expectType<Same<typeof step.from, Address.Address>>();
    expectType<Same<typeof step.chainId, number>>();
    const pending = yield* Tx.submit(step, { id: "0x01" });
    expectType<Same<typeof pending, Tx.Pending>>();
    receipts.push(...(yield* Tx.wait(pending, { errors: Err.of(step.calls) })));
  }
  return receipts;
});
expectType<Same<Effect.Success<typeof flow>, Array<Receipt.Receipt>>>();
// by hand, the wait compares the chain of what it is given with the transport's: a send does not
expectType<Same<Effect.Error<typeof flow>, Tx.Failure<Declared> | Transport.UnknownChain>>();
expectType<Same<Effect.Services<typeof flow>, Env>>();
expectType<
  Same<Extract<Tx.Failure<Declared>, { readonly _tag: "TransportUnknownChain" }>, never>
>();

// a plan signs nothing: it fails with what a signer and a node can say, and no more
expectType<
  Same<
    Effect.Error<ReturnType<typeof Tx.plan<typeof calls>>>,
    Tx.Unsupported | Tx.NoContract | Signer.Error | Node
  >
>();
// a submit waits for nothing: no transaction was dropped yet
type Submitted = Effect.Error<ReturnType<typeof Tx.submit<typeof deposit>>>;
expectType<Same<Extract<Submitted, { readonly _tag: "TxDropped" }>, never>>();
expectType<
  Same<Extract<Submitted, { readonly _tag: "TxReverted" }>, Tx.Reverted<ExceededMaxDeposit>>
>();

// --- wait: who is asked is in the type ---------------------------------------------------------
// a hash from anywhere: one receipt, and a node is enough
export const byHash = Tx.wait(hash, { confirmations: 3 });
expectType<
  Same<
    typeof byHash,
    Effect.Effect<
      Receipt.Receipt,
      Tx.Reverted<never> | Tx.Dropped | Tx.Lost | Tx.Unsupported | Node,
      Transport.Transport
    >
  >
>();

declare const transactions: Tx.Transactions;
declare const handle: Tx.Handle;
// transaction hashes: any node knows where they stand
export const byHashes = Tx.wait(transactions, { errors: Err.of(calls) });
expectType<Same<Effect.Services<typeof byHashes>, Transport.Transport>>();
// what a signer answered says its chain: on a transport of another one it is not waited for
expectType<
  Same<
    Effect.Error<typeof byHashes>,
    Tx.Reverted<Declared> | Tx.Dropped | Tx.Lost | Tx.Unsupported | Transport.UnknownChain | Node
  >
>();
// the calls that were sent say as much as their errors
export const byCalls = Tx.wait(transactions, { calls });
expectType<Same<typeof byCalls, typeof byHashes>>();
export const onItsChain = (pending: Tx.Pending) =>
  Tx.wait(pending).pipe(Transport.on(pending.chainId));
expectType<
  Same<Effect.Services<ReturnType<typeof onItsChain>>, Signer.Sender | Transport.Chains>
>();
// a handle: only its signer knows it
export const byHandle = Tx.wait(handle);
expectType<Same<Effect.Services<typeof byHandle>, Env>>();
expectType<
  Same<
    Effect.Error<typeof byHandle>,
    | Tx.Reverted<never>
    | Tx.Dropped
    | Tx.Lost
    | Tx.Unsupported
    | Transport.UnknownChain
    | Signer.Error
    | Node
  >
>();
// a hash says no chain: its wait has no such failure
expectType<
  Same<Extract<Effect.Error<typeof byHash>, { readonly _tag: "TransportUnknownChain" }>, never>
>();

// what was stored comes back as plain data: written as text, and read as a pending or none.
// A text that is no pending is a failure: it may have been sent
export const written: string = Tx.toJson(transactions);
export const stored = Tx.fromJson(localStorage.getItem("transfer"));
expectType<Same<typeof stored, Effect.Effect<Option.Option<Tx.Pending>, Tx.Lost>>>();
expectType<Same<Tx.Pending, Tx.Transactions | Tx.Handle>>();
// what each transaction went out with is the fields of a submit: given back with no cast
expectType<Same<Tx.Transactions["fields"], ReadonlyArray<Tx.Fields> | undefined>>();
export const again = (sent: Tx.Fields) => Tx.submit(deposit, { fields: sent });
// and with the blobs of one that carried them, which are not stored with it
export const againWithBlobs = (sent: Tx.Fields, sidecar: Blob.Sidecar) =>
  Tx.submit(deposit, { fields: { ...sent, sidecar } });
// @ts-expect-error the parts of a sidecar are not one: `new Blob.Sidecar` makes one of them
Tx.fields({ sidecar: { blobs: [], commitments: [], proofs: [] } });

// --- speedUp and cancel: in the place of what is not mined yet --------------------------------
export const faster = Tx.speedUp(transactions);
expectType<
  Same<
    typeof faster,
    Effect.Effect<
      Tx.Transactions,
      Signer.Rejected | Tx.Unsupported | Tx.Lost | Tx.Partial | Signer.Error | Node,
      Env
    >
  >
>();
expectType<Same<typeof Tx.cancel, typeof Tx.speedUp>>();
// what was stored, whoever sent it: a pending of a wallet is refused as it runs
export const button = stored.pipe(
  Effect.flatMap(Effect.fromOption),
  Effect.flatMap((pending) => Tx.cancel(pending)),
);
Tx.speedUp(transactions, { maxGasPrice: 200n * 10n ** 9n });
Tx.speedUp(transactions, { maxFee: 10n ** 15n, maxGasPrice: 200n * 10n ** 9n });
// the name of `maxGasPrice` before: options kept in a variable are read for it too
const old = { limit: 5n, timeout: "1 minute" } as const;
// @ts-expect-error it is `maxGasPrice`
Tx.send(deposit, old);
// @ts-expect-error it is `maxGasPrice`
Tx.submit(deposit, old);
// @ts-expect-error it is `maxGasPrice`
Tx.sendOnce(deposit, { ...old, key: "invoice-7" });
// @ts-expect-error it is `maxGasPrice`
Tx.estimate(deposit, old);
// @ts-expect-error it is `maxGasPrice`
Tx.prepare(deposit, old);
// @ts-expect-error it is `maxGasPrice`
Tx.speedUp(transactions, old);
// @ts-expect-error it is `maxGasPrice`
Tx.cancel(transactions, old);
// @ts-expect-error it is `maxGasPrice`, for an operation too
UserOperation.prepare(account, [deposit], old);
// @ts-expect-error a maximum is an option, and no part of a call
Tx.send({ to: "0x1111111111111111111111111111111111111111" as Address.Address, maxFee: 5n });
Tx.speedUp(transactions, { fees: { maxFeePerGas: 90n, maxPriorityFeePerGas: 5n } });
// @ts-expect-error the gas stays: only what is paid for it changes
Tx.speedUp(transactions, { fees: { gas: 21_000n } });
// @ts-expect-error a hash says neither its call nor its fees
Tx.speedUp(hash);

// --- receipt: where one transaction stands now, and nothing is waited for ----------------------
export const now = Tx.receipt(hash);
expectType<
  Same<
    typeof now,
    Effect.Effect<Option.Option<Receipt.Receipt>, Tx.Reverted<never> | Node, Transport.Transport>
  >
>();
export const nowWithErrors = Tx.receipt(hash, { errors: Err.of(calls) });
expectType<Same<Effect.Error<typeof nowWithErrors>, Tx.Reverted<Declared> | Node>>();
// the transactions of a batch, when the wallet said them: each is a hash to wait for or to show
expectType<Same<Tx.Handle["hashes"], ReadonlyArray<Hash.Hash> | undefined>>();
expectType<Same<Tx.Handle.Status["_tag"], "Pending" | "Included" | "Reverted" | "Dropped">>();
// what a signer knows of a revert, it says: a hash is enough
export const reverted: ReadonlyArray<Tx.Handle.Status> = [
  { _tag: "Reverted", hashes: [hash] },
  { _tag: "Reverted", hashes: [hash], call: 1, data: "0x" },
];
// @ts-expect-error nothing reverted in a handle that is included
export const included: Tx.Handle.Status = { _tag: "Included", hashes: [hash], call: 1 };

// @ts-expect-error a depth is a number of blocks, "safe" or "finalized"
Tx.wait(hash, { confirmations: "latest" });
// @ts-expect-error a call is not something that was submitted
Tx.wait(deposit);
// @ts-expect-error a receipt is of one hash, and waits for no depth
Tx.receipt(hash, { confirmations: 3 });

/** Ether goes to somebody: without a `to`, a call has code to deploy. */
export const lost = (maybe: Address.Address | undefined) => [
  // @ts-expect-error no `to`: the ether would be lost
  Tx.send({ value: 1n }),
  // @ts-expect-error `to` is the name of the field
  Tx.send({ address: me, value: 1n }),
  // @ts-expect-error an address that may not be there
  Tx.send({ to: maybe, value: 1n }),
  // @ts-expect-error in a list too
  Tx.send([{ to: me, value: 1n }, { value: 1n }]),
  Tx.send({ to: maybe, data: "0x6000" }),
];

/** The two capabilities that have a standard are typed. Any other is open. */
export const asked = [
  Tx.send(deposit, {
    capabilities: {
      paymasterService: { url: "https://paymaster.example", context: { policyId: "7" } },
      dataSuffix: { value: "0x07", optional: true },
      flowControl: { optional: true, onFailure: ["halt"] },
    },
  }),
  // @ts-expect-error `url`, and not `uri`: a wallet drops it
  Tx.send(deposit, { capabilities: { paymasterService: { uri: "https://paymaster.example" } } }),
  // @ts-expect-error a misspelt key beside the right one
  Tx.capabilities({ paymasterService: { url: "https://a.example", option: true } }),
  // @ts-expect-error bytes, and no text
  Tx.capabilities({ dataSuffix: { value: "bc_b7k3p9da" } }),
  // @ts-expect-error `optional` is a boolean, whatever the name
  Tx.capabilities({ flowControl: { optional: "yes" } }),
];

/** How a call is sent goes beside it, never on it. */
export const misplaced = [
  // @ts-expect-error Give it in the options: { from }
  Tx.send({ from: me, to: me, value: 1n }),
  // @ts-expect-error Give it in the options: { fields: { gas } }
  Tx.send({ to: me, value: 1n, gas: 21_000n }),
  // @ts-expect-error The transport says the chain: Transport.on(chain)
  Tx.send({ to: me, value: 1n, chainId: 1 }),
  Tx.send({ to: me, value: 1n }, { from: me, fields: { gas: 21_000n } }),
];

/** The same of a call that is prepared or signed elsewhere, in the same words. */
export const elsewhere = [
  // @ts-expect-error Give it in the options: { from }
  Safe.prepare(me, [{ from: me, to: me, value: 1n }]),
  // @ts-expect-error no `to`: the ether would be lost
  Safe.prepare(me, [{ value: 1n }]),
  // @ts-expect-error Give it in the options: { from }
  UserOperation.prepare(account, [{ from: me, to: me, value: 1n }]),
  // @ts-expect-error no `to`: the ether would be lost
  UserOperation.prepare(account, [{ value: 1n }]),
  // @ts-expect-error Give it in the options: { from }
  UserOperation.prepareSponsored(account, [{ from: me, to: me, value: 1n }]),
  // @ts-expect-error Give it in the options: { from }
  Signer.signTransaction({ from: me, to: me, value: 1n }),
  // @ts-expect-error no `to`: the ether would be lost
  Signer.signTransaction({ value: 1n }),
  // @ts-expect-error This call only reads: owners would sign what does nothing
  Safe.prepare(me, [Erc20(me).balanceOf(me)]),
  // @ts-expect-error This call only reads
  UserOperation.prepare(account, [Erc20(me).balanceOf(me)]),
  // @ts-expect-error This call only reads
  UserOperation.prepareSponsored(account, [Erc20(me).balanceOf(me)]),
  // @ts-expect-error This call only reads
  Signer.signTransaction(Erc20(me).balanceOf(me)),
  Safe.prepare(me, [{ to: me, value: 1n }, deposit]),
  UserOperation.prepare(account, [{ to: me, value: 1n }, deposit]),
  Signer.signTransaction({ to: me, value: 1n }, { from: me }),
];
