import { describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, type Option, pipe } from "effect";
import {
  Abi,
  type Address,
  type Call,
  type Deploy,
  Erc20,
  Err,
  type Fn,
  type Hash,
  type Hex,
  type Revert,
  type RpcError,
  Signer,
  type Transaction,
  type Transport,
  type TransportError,
  Tx,
} from "../../src/index.ts";
import { type SmartAccount, UserOperation } from "../../src/erc4337.ts";
import type { Fee } from "../../src/op-stack.ts";
import type { Receipt } from "../../src/rpc.ts";
import { Safe } from "../../src/safe.ts";
import {
  type ExceededMaxDeposit,
  type ExceededMaxWithdraw,
  type Failed,
  type InsufficientAllowance,
  type InsufficientBalance,
  type InvalidReceiver,
  type InvalidSpender,
  Probe,
  Token,
  Vault,
} from "../contract/definitions.ts";

// Values that exist: the file is also loaded by the test runner, which runs every line of it.
const TOKEN = `0x${"70".repeat(20)}` as Address.Address;
const VAULT = `0x${"7a".repeat(20)}` as Address.Address;
const me = `0x${"a1".repeat(20)}` as Address.Address;
const account = {} as SmartAccount.SmartAccount;
const hash: Hash.Hash = `0x${"11".repeat(32)}`;
const transactions: Tx.Transactions = { _tag: "Transactions", hashes: [], from: me, chainId: 1 };
const handle: Tx.Handle = { _tag: "Handle", kind: "eip5792", id: "0x01", from: me, chainId: 1 };
const stepOf = <E>(calls: Tx.Step<E>["calls"]): Tx.Step<E> => ({
  _tag: "Calls",
  calls,
  atomic: true,
  from: me,
  chainId: 1,
});

const PROBE = `0x${"9b".repeat(20)}` as Address.Address;
const approve = { to: TOKEN, data: Token.approve(VAULT, 1n) };
const deposit = { to: VAULT, data: Vault.deposit(1n, me) };
const pay = { to: me, value: 1n };
/** A payable function, with what it is paid. */
const paid = { to: PROBE, data: Probe.pay(), value: 1n };
/** Raw bytes, with ether: what `Call.make` made. */
const raw = { to: PROBE, data: "0xd0e30db0" as Hex.Hex, value: 1n };
/** No address: the bytes are the code of a deployment. */
const deployment = { data: "0x6080" as Hex.Hex };

/** The errors a call of the token declares, and the two the vault adds. */
type OfToken = InsufficientBalance | InvalidReceiver | InsufficientAllowance | InvalidSpender;
type OfVault = OfToken | ExceededMaxDeposit | ExceededMaxWithdraw;

type Env = Signer.Sender | Transport.Transport;
type Node = RpcError.RpcError | TransportError.TransportError;
type Of<T> = T extends Effect.Effect<infer A, infer E, infer R> ? { a: A; e: E; r: R } : never;

// The assertions are checked by `vp check`: nothing built here is ever run.
describe("types of a call", () => {
  it("is a function's data at an address, raw bytes, ether alone, or a deployment", () => {
    expectTypeOf(approve).toExtend<Call.Call<boolean, OfToken>>();
    expectTypeOf(paid).toExtend<Call.Call<bigint, Failed>>();
    expectTypeOf(raw).toExtend<Call.Call>();
    expectTypeOf(pay).toExtend<Call.Call>();
    expectTypeOf(deployment).toExtend<Call.Call>();
  });

  it("has a value only with a payable function, raw data or no data", () => {
    const transfer = Erc20.transfer(me, 1n);
    expectTypeOf({ to: TOKEN, data: transfer, value: 1n }).not.toExtend<Call.Call>();
    expectTypeOf({ to: TOKEN, data: Erc20.balanceOf(me), value: 1n }).not.toExtend<Call.Call>();
    // a value that is not there may be said
    expectTypeOf({ to: TOKEN, data: transfer, value: undefined }).toExtend<Call.Call>();
    // a function's data goes to an address: only raw bytes deploy
    expectTypeOf({ data: transfer }).not.toExtend<Call.Call>();
  });
});

describe("types of Tx.send", () => {
  it("one call gives a receipt, several give a list of them", () => {
    expectTypeOf<
      Of<ReturnType<typeof Tx.send<typeof deposit>>>["a"]
    >().toEqualTypeOf<Receipt.Receipt>();
    expectTypeOf(Tx.send(deposit)).toEqualTypeOf<
      Effect.Effect<Receipt.Receipt, Tx.Failure<OfVault>, Env>
    >();
    expectTypeOf(Tx.send([approve, deposit])).toEqualTypeOf<
      Effect.Effect<ReadonlyArray<Receipt.Receipt>, Tx.Failure<OfVault>, Env>
    >();
    // a raw call declares no error
    expectTypeOf(Tx.send(pay)).toEqualTypeOf<
      Effect.Effect<Receipt.Receipt, Tx.Failure<never>, Env>
    >();
  });

  it("takes each shape of call, and fails with the errors its function declares", () => {
    type Sent<E> = Effect.Effect<Receipt.Receipt, Tx.Failure<E>, Env>;
    // a standard's functions declare no error; a contract's declare all of its own
    expectTypeOf(Tx.send({ to: TOKEN, data: Erc20.transfer(me, 1n) })).toEqualTypeOf<Sent<never>>();
    expectTypeOf(Tx.send({ to: TOKEN, data: Token.transfer(me, 1n) })).toEqualTypeOf<
      Sent<OfToken>
    >();
    expectTypeOf(Tx.send(paid)).toEqualTypeOf<Sent<Failed>>();
    // raw bytes, ether alone and a deployment declare none
    expectTypeOf(Tx.send(raw)).toEqualTypeOf<Sent<never>>();
    expectTypeOf(Tx.send(pay)).toEqualTypeOf<Sent<never>>();
    expectTypeOf(Tx.send(deployment)).toEqualTypeOf<Sent<never>>();
    // a list fails with the errors of every function in it
    expectTypeOf(Tx.send([approve, paid, raw, pay, deployment])).toEqualTypeOf<
      Effect.Effect<ReadonlyArray<Receipt.Receipt>, Tx.Failure<OfToken | Failed>, Env>
    >();
    expectTypeOf(Tx.send([raw, pay, deployment])).toEqualTypeOf<
      Effect.Effect<ReadonlyArray<Receipt.Receipt>, Tx.Failure<never>, Env>
    >();
  });

  it("sends value only with a payable function, raw data or no data", () => {
    // @ts-expect-error transfer is not payable: its call has no value
    void Tx.send({ to: TOKEN, data: Erc20.transfer(me, 1n), value: 1n });
    // @ts-expect-error nor has a read
    void Tx.send({ to: TOKEN, data: Erc20.balanceOf(me), value: 1n });
    // @ts-expect-error in a list neither
    void Tx.send([approve, { to: TOKEN, data: Erc20.transfer(me, 1n), value: 1n }]);
    // @ts-expect-error a function's data needs an address: only raw bytes deploy
    void Tx.send({ data: Erc20.transfer(me, 1n) });
    expectTypeOf(Tx.send).toBeCallableWith({ to: PROBE, data: Probe.pay(), value: 1n });
    expectTypeOf(Tx.send).toBeCallableWith({ to: PROBE, data: Probe.pay() });
    expectTypeOf(Tx.send).toBeCallableWith({ to: me, data: "0x", value: 1n });
    expectTypeOf(Tx.send).toBeCallableWith({ data: "0x6080", value: 1n });
  });

  it("fails with everything sending can fail with, and nothing else", () => {
    expectTypeOf<Tx.Failure<OfToken>>().toEqualTypeOf<
      | Signer.Rejected
      | Tx.Reverted<OfToken>
      | Tx.Dropped
      | Tx.Lost
      | Tx.Unsupported
      | Tx.NoContract
      | Tx.Partial
      | Abi.Error
      | Signer.Error
      | Node
    >();
    expectTypeOf<Tx.Failure<never>["_tag"]>().toEqualTypeOf<
      | "SignerRejected"
      | "TxReverted"
      | "TxDropped"
      | "TxLost"
      | "TxUnsupported"
      | "TxNoContract"
      | "TxPartial"
      | "AbiError"
      | "SignerError"
      | "RpcError"
      | "TransportError"
    >();
  });

  it("the reason of a revert is one of the errors of the calls, or a plain revert", () => {
    const handled = Tx.send([approve, deposit]).pipe(
      Effect.catchTag("TxReverted", (error) => {
        expectTypeOf(error.reason).toEqualTypeOf<OfVault | Revert.Revert | Tx.Unexplained>();
        if (error.reason._tag === "ERC4626ExceededMaxDeposit") {
          expectTypeOf(error.reason.max).toEqualTypeOf<bigint>();
        }
        expectTypeOf(error.call).toEqualTypeOf<number | undefined>();
        return Effect.succeed(error.receipts);
      }),
    );
    expectTypeOf<Extract<Of<typeof handled>["e"], { _tag: "TxReverted" }>>().toEqualTypeOf<never>();
  });

  it("takes a write whose mutability is a type parameter, as a helper of one's own passes it", () => {
    const sendWrite = <A, E, M extends "nonpayable" | "payable", F>(call: Call.Write<A, E, M, F>) =>
      Tx.send(call);
    const sendPiped = <A, E, M extends "nonpayable" | "payable", F>(call: Call.Write<A, E, M, F>) =>
      call.pipe(Tx.send);
    type Sent<E, F = never> = Effect.Effect<Receipt.Receipt, Tx.Failure<E, F>, Env>;
    expectTypeOf(sendWrite(Token(TOKEN).transfer(me, 1n))).toEqualTypeOf<Sent<OfToken>>();
    expectTypeOf(sendPiped(Token(TOKEN).transfer(me, 1n))).toEqualTypeOf<Sent<OfToken>>();
    expectTypeOf(sendWrite(Probe(PROBE).pay())).toEqualTypeOf<Sent<Failed>>();
    // a list of them, too
    const sendAll = <A, E, M extends "nonpayable" | "payable", F>(
      calls: ReadonlyArray<Call.Write<A, E, M, F>>,
    ) => Tx.send(calls);
    expectTypeOf(sendAll([Token(TOKEN).transfer(me, 1n)])).toEqualTypeOf<
      Effect.Effect<ReadonlyArray<Receipt.Receipt>, Tx.Failure<OfToken>, Env>
    >();
  });

  it("takes on a call no word that says how it is sent", () => {
    type Options = keyof Tx.SendOnceOptions | keyof Tx.OnSigned<never, never>;
    // each option and each field, those that come later too
    expectTypeOf<Exclude<Options | keyof Tx.Fields, keyof Tx.Misplaced>>().toEqualTypeOf<never>();
    // and none that a call has
    expectTypeOf<"to" | "data" | "value">().not.toExtend<keyof Tx.Misplaced>();
    const wrong = { from: me, to: me, value: 1n };
    // @ts-expect-error Give it in the options: { from }
    void Tx.send({ from: me, to: me, value: 1n });
    // @ts-expect-error in a variable too
    void Tx.send(wrong);
    // @ts-expect-error in a list too
    void Tx.send([pay, { from: me, to: me, value: 1n }]);
    // @ts-expect-error a variable in a list. Beside a wider one, TypeScript forgets its other names
    void Tx.send([wrong]);
    // @ts-expect-error Give it in the options: { fields: { gas } }
    void Tx.send({ to: me, value: 1n, gas: 21_000n });
    // @ts-expect-error The field is `value`, in wei
    void Tx.send({ to: me, data: "0x", amount: 1n });
    // @ts-expect-error The field is `data`
    void Tx.send({ to: me, value: 1n, input: "0x" });
    // @ts-expect-error Give `gas` in the options: { fields: { gas } }
    void Tx.send({ to: me, value: 1n, gasLimit: 21_000n });
    // @ts-expect-error beside the bytes of a function
    void Tx.send({ ...deposit, from: me });
    // @ts-expect-error nor to submit
    void Tx.submit(wrong);
    // @ts-expect-error nor to plan
    void Tx.plan(wrong);
    // @ts-expect-error nor to prepare
    void Tx.prepare(wrong);
    // @ts-expect-error nor to estimate
    void Tx.estimate(wrong);
    // @ts-expect-error nor to simulate
    void Tx.simulate(wrong);
    // @ts-expect-error nor to preview
    void Tx.preview(wrong);
    // @ts-expect-error nor once
    void Tx.sendOnce(wrong, { key: "salary" });
    // @ts-expect-error nor what `Tx.prepare` gave: its nonce and its fees would be read again
    void Effect.flatMap(Tx.prepare(pay), (prepared) => Tx.send(prepared));
    // @ts-expect-error nor to a Safe
    void Safe.prepare(me, [wrong]);
    // @ts-expect-error nor to the operation of a smart account
    void UserOperation.prepare(account, [wrong]);
    // @ts-expect-error nor to one that somebody else pays for
    void UserOperation.prepareSponsored(account, [wrong]);
    // @ts-expect-error nor to a signature
    void Signer.signTransaction(wrong);
    // @ts-expect-error a Safe pays nobody either
    void Safe.prepare(me, [{ value: 1n }]);
    // @ts-expect-error nor does a smart account
    void UserOperation.prepare(account, [{ value: 1n }]);
    // what else a value of yours has does no harm
    void Tx.send({ id: 7, name: "Ada", to: me, value: 1n } as const);
  });

  it("takes no call that only reads: it is an effect, and is run", () => {
    const read = Token(TOKEN).balanceOf(me);
    const write = Token(TOKEN).transfer(me, 1n);
    type Refused = Effect.Effect<unknown, unknown, unknown>;
    expectTypeOf(read).toExtend<Refused>();
    expectTypeOf(read).not.toExtend<Tx.Sendable>();
    expectTypeOf(write).toExtend<Tx.Sendable>();
    // @ts-expect-error This call only reads
    void Tx.send(read);
    // @ts-expect-error piped too
    void read.pipe(Tx.send);
    // @ts-expect-error nor among others
    void Tx.send([write, read]);
    // @ts-expect-error nor to submit
    void Tx.submit(read);
    // @ts-expect-error nor in a list to submit
    void Tx.submit([write, read]);
    // @ts-expect-error nor to plan
    void Tx.plan(read);
    // @ts-expect-error nor to estimate
    void Tx.estimate([write, read]);
    // it is simulated, among the calls it comes after
    void Tx.simulate([write, read], { from: me });
  });

  it("takes a function whose mutability nobody knows, as one of a JSON ABI read at run time", () => {
    const loose = Token.transfer(me, 1n) as Fn.Data<unknown, never, Fn.Mutability>;
    void Tx.send({ to: TOKEN, data: loose });
    void Tx.send(loose.at(TOKEN) as Call.Write<unknown, never, Fn.Mutability>);
    const calls: ReadonlyArray<Call.Call> = [pay];
    void Tx.send(calls);
  });

  it("takes the options of the three, and no id", () => {
    expectTypeOf(Tx.send).toBeCallableWith(deposit, {
      batch: "never",
      from: me,
      confirmations: "finalized",
      capabilities: { paymasterService: { url: "https://paymaster.example", optional: true } },
      fields: [{ gas: 1n }],
    });
    // @ts-expect-error an id names one signature: a send may take several
    void Tx.send(deposit, { id: "0x01" });
    // @ts-expect-error calls go together, as one, or never
    void Tx.send(deposit, { batch: "always" });
    // @ts-expect-error a hash is not a call
    void Tx.send(hash);
  });
});

describe("types of Tx.prepare", () => {
  type Whole<E, A, R = Env> = Effect.Effect<
    A,
    Tx.Reverted<E> | Tx.Unsupported | Tx.NoContract | Signer.Error | Abi.Error | Node,
    R
  >;

  it("gives one transaction for a call, and one for each of a list", () => {
    expectTypeOf(Tx.prepare(deposit)).toEqualTypeOf<Whole<OfVault, Tx.Prepared>>();
    expectTypeOf(Tx.prepare(deposit, { from: me })).toEqualTypeOf<
      Whole<OfVault, Tx.Prepared, Transport.Transport>
    >();
    expectTypeOf(Tx.prepare([approve, raw], { from: me })).toEqualTypeOf<
      Whole<OfToken, ReadonlyArray<Tx.Prepared>, Transport.Transport>
    >();
    expectTypeOf(Token(TOKEN).transfer(me, 1n).pipe(Tx.prepare)).toEqualTypeOf<
      Whole<OfToken, Tx.Prepared>
    >();
  });

  it("gives what serialises, with the nonce, the chain and the gas always there", () => {
    expectTypeOf<Tx.Prepared>().toExtend<Transaction.Unsigned>();
    expectTypeOf<Pick<Tx.Prepared, "nonce" | "chainId" | "gas">>().toEqualTypeOf<{
      readonly nonce: number;
      readonly chainId: number;
      readonly gas: bigint;
    }>();
    const read = Token(TOKEN).balanceOf(me);
    // @ts-expect-error a call that only reads is not sent
    void Tx.prepare(read, { from: me });
  });
});

describe("types of Tx.estimate", () => {
  type One = readonly [Tx.EstimatedFields];
  type Estimated<E, C = Tx.Cost<One>, R = Env> = Effect.Effect<
    C,
    Tx.Reverted<E> | Tx.Unsupported | Signer.Error | Abi.Error | Node,
    R
  >;

  it("asks the signer who sends, unless `from` is given: a node is then enough", () => {
    expectTypeOf(Tx.estimate(deposit)).toEqualTypeOf<Estimated<OfVault>>();
    expectTypeOf(Tx.estimate(deposit, { fields: { gas: 1n } })).toEqualTypeOf<Estimated<OfVault>>();
    expectTypeOf(Tx.estimate(deposit, { from: me })).toEqualTypeOf<
      Estimated<OfVault, Tx.Cost<One>, Transport.Transport>
    >();
    const passed = (options: Tx.EstimateOptions) => Tx.estimate(deposit, options);
    expectTypeOf<ReturnType<typeof passed>>().toEqualTypeOf<Estimated<OfVault>>();
  });

  it("fails with the errors of every call", () => {
    expectTypeOf(Tx.estimate([approve, paid, raw, pay, deployment])).toEqualTypeOf<
      Estimated<OfToken | Failed, Tx.Cost>
    >();
    expectTypeOf(Tx.estimate(pay)).toEqualTypeOf<Estimated<never>>();
    expectTypeOf(Token(TOKEN).transfer(me, 1n).pipe(Tx.estimate)).toEqualTypeOf<
      Estimated<OfToken>
    >();
  });

  it("gives the fields a send takes, and takes the sender and the fields", () => {
    expectTypeOf<Tx.Cost["fields"]>().toEqualTypeOf<ReadonlyArray<Tx.EstimatedFields>>();
    expectTypeOf<Tx.Cost<One>>().toExtend<Tx.Cost>();
    expectTypeOf(Tx.send).toBeCallableWith(deposit, { fields: [] as unknown as One });
    expectTypeOf(Tx.send).toBeCallableWith([approve, deposit], {
      fields: [] as ReadonlyArray<Tx.EstimatedFields>,
    });
    expectTypeOf(Tx.estimate).toBeCallableWith(deposit, { from: me, fields: { gas: 1n } });
    expectTypeOf(Tx.estimate).toBeCallableWith([approve, deposit], { fields: [{}, { gas: 1n }] });
    // @ts-expect-error it sends nothing: there is nothing to group
    void Tx.estimate(deposit, { batch: "never" });
  });
});

describe("types of Tx.plan and Tx.submit", () => {
  it("a plan is steps that hold the errors of their calls", () => {
    expectTypeOf(Tx.plan([approve, deposit])).toEqualTypeOf<
      Effect.Effect<
        ReadonlyArray<Tx.Step<OfVault>>,
        Tx.Unsupported | Tx.NoContract | Signer.Error | Node,
        Env
      >
    >();
    expectTypeOf(Tx.plan(approve)).toEqualTypeOf<
      Effect.Effect<
        ReadonlyArray<Tx.Step<OfToken>>,
        Tx.Unsupported | Tx.NoContract | Signer.Error | Node,
        Env
      >
    >();
    // every shape of call: those that declare no error add none
    expectTypeOf(Tx.plan([paid, raw, pay, deployment])).toEqualTypeOf<
      Effect.Effect<
        ReadonlyArray<Tx.Step<Failed>>,
        Tx.Unsupported | Tx.NoContract | Signer.Error | Node,
        Env
      >
    >();
    expectTypeOf(Tx.plan(raw)).toEqualTypeOf<
      Effect.Effect<
        ReadonlyArray<Tx.Step<never>>,
        Tx.Unsupported | Tx.NoContract | Signer.Error | Node,
        Env
      >
    >();
    // a step of calls whose errors are not known is still a step
    expectTypeOf<Tx.Step<OfToken>>().toExtend<Tx.Step>();
  });

  it("a submit fails with what one signature can fail with: nothing was waited for", () => {
    type Submitted<E> = Effect.Effect<
      Tx.Pending,
      | Signer.Rejected
      | Tx.Unsupported
      | Tx.NoContract
      | Tx.Partial
      | Tx.Lost
      | Tx.Reverted<E>
      | Abi.Error
      | Signer.Error
      | Node,
      Env
    >;
    expectTypeOf(Tx.submit(deposit)).toEqualTypeOf<Submitted<OfVault>>();
    expectTypeOf(Tx.submit([approve, pay])).toEqualTypeOf<Submitted<OfToken>>();
    expectTypeOf(Tx.submit([paid, raw, deployment])).toEqualTypeOf<Submitted<Failed>>();
    expectTypeOf(Tx.submit(raw)).toEqualTypeOf<Submitted<never>>();
    // a step carries the errors of its calls with it
    const step = stepOf([deposit]);
    expectTypeOf(step).toEqualTypeOf<Tx.Step<OfVault>>();
    expectTypeOf(Tx.submit(step)).toEqualTypeOf<Submitted<OfVault>>();
    expectTypeOf(Tx.submit).toBeCallableWith(step, { id: "0x01", fields: { nonce: 1 } });
    // calls are grouped by the submit, and a step was by Tx.plan
    expectTypeOf(Tx.submit).toBeCallableWith([approve, pay], { batch: "atomic", id: "0x01" });
    // @ts-expect-error a step has no batch
    void Tx.submit(step, { batch: "atomic" });
    // read whole where it is given as a value
    expectTypeOf(pipe(deposit, Tx.submit)).toEqualTypeOf<Submitted<OfVault>>();
    expectTypeOf<
      Extract<Of<Submitted<never>>["e"], { _tag: "TxDropped" }>
    >().toEqualTypeOf<never>();
  });
});

describe("types of Tx.wait", () => {
  const byHash = Tx.wait(hash);

  /** What a wait on what a signer answered gives: it may be for another chain than the transport's. */
  type Waited<E, More = never, R = Transport.Transport> = Effect.Effect<
    ReadonlyArray<Receipt.Receipt>,
    Tx.Reverted<E> | Tx.Dropped | Tx.Lost | Tx.Unsupported | Transport.UnknownChain | Node | More,
    R
  >;

  it("a hash needs no signer, and gives one receipt", () => {
    expectTypeOf(Tx.wait(hash)).toEqualTypeOf<
      Effect.Effect<
        Receipt.Receipt,
        Tx.Reverted<never> | Tx.Dropped | Tx.Lost | Tx.Unsupported | Node,
        Transport.Transport
      >
    >();
    expectTypeOf(Tx.wait).toBeCallableWith(hash, { confirmations: 3 });
    expectTypeOf(Tx.wait).toBeCallableWith(hash, { confirmations: "safe" });
  });

  it("transaction hashes need no signer either, and a handle does", () => {
    const pending: Tx.Pending = handle;
    expectTypeOf(Tx.wait(transactions)).toEqualTypeOf<Waited<never>>();
    expectTypeOf(Tx.wait(handle)).toEqualTypeOf<Waited<never, Signer.Error, Env>>();
    expectTypeOf(Tx.wait(pending)).toEqualTypeOf<Waited<never, Signer.Error, Env>>();
  });

  it("Err.of gives the errors of the functions called, and none for the rest", () => {
    expectTypeOf(Err.of([approve, deposit])).toEqualTypeOf<ReadonlyArray<Err.Declared<OfVault>>>();
    expectTypeOf(Err.of([paid, raw, pay, deployment])).toEqualTypeOf<
      ReadonlyArray<Err.Declared<Failed>>
    >();
    expectTypeOf(Err.of([raw, pay, deployment])).toEqualTypeOf<
      ReadonlyArray<Err.Declared<never>>
    >();
    // those of a step are the ones its calls declare
    const step = stepOf([approve, raw]);
    expectTypeOf(Err.of(step.calls)).toEqualTypeOf<ReadonlyArray<Err.Declared<OfToken>>>();
  });

  it("the errors given type the reason of a revert", () => {
    const errors = Err.of([approve, deposit]);
    expectTypeOf(Tx.wait(transactions, { errors })).toEqualTypeOf<Waited<OfVault>>();
    // those of a step are the ones `Tx.plan` typed it with
    const step = stepOf([approve]);
    expectTypeOf(Tx.wait(transactions, { errors: Err.of(step.calls) })).toEqualTypeOf<
      Waited<OfToken>
    >();
    const failed = Tx.wait(transactions, { errors }).pipe(
      Effect.catchTag("TxReverted", (error) => Effect.succeed(error.reason)),
    );
    expectTypeOf<
      Extract<Of<typeof failed>["a"], { _tag: "ERC20InvalidSpender" }>
    >().toEqualTypeOf<InvalidSpender>();
  });

  it("the calls given type it too: those of a step, one call, a list, and of a hash", () => {
    expectTypeOf(Tx.wait(transactions, { calls: approve })).toEqualTypeOf<Waited<OfToken>>();
    const calls = [approve, deposit] as const;
    expectTypeOf(Tx.wait(transactions, { calls })).toEqualTypeOf<Waited<OfVault>>();
    const options = { calls: [approve, deposit], confirmations: 2 };
    expectTypeOf(Tx.wait(transactions, options)).toEqualTypeOf<Waited<OfVault>>();
    const step = stepOf([approve]);
    expectTypeOf(Tx.wait(transactions, { calls: step.calls })).toEqualTypeOf<Waited<OfToken>>();
    const ofHash = Tx.wait(hash, { calls: approve });
    expectTypeOf<Extract<Of<typeof ofHash>["e"], Tx.Reverted<any>>>().toEqualTypeOf<
      Tx.Reverted<OfToken>
    >();
    // with errors that they do not declare
    const both = Tx.wait(transactions, { calls: pay, errors: Err.of([approve]) });
    expectTypeOf(both).toEqualTypeOf<Waited<OfToken>>();
    // @ts-expect-error a record of calls is no list
    void Tx.wait(transactions, { calls: { approve, deposit } });
  });

  it("piped bare, it says that nothing is known of a revert", () => {
    const waited = Effect.flatMap(Effect.succeed(handle as Tx.Pending), Tx.wait);
    expectTypeOf(waited).toEqualTypeOf<Waited<never, Signer.Error, Env>>();
  });

  it("only what says its chain can be on another one: a hash, and a send, cannot", () => {
    type Failed<T> = Extract<Of<T>["e"], { readonly _tag: "TransportUnknownChain" }>;
    expectTypeOf<Failed<ReturnType<typeof Tx.wait<[]>>>>().toEqualTypeOf<Transport.UnknownChain>();
    expectTypeOf<Failed<typeof byHash>>().toEqualTypeOf<never>();
    // a send waits on the transport it has just submitted on
    expectTypeOf<
      Extract<Tx.Failure<never>, { readonly _tag: "TransportUnknownChain" }>
    >().toEqualTypeOf<never>();
    expectTypeOf<Failed<ReturnType<typeof Tx.send<typeof pay>>>>().toEqualTypeOf<never>();
  });

  it("refuses what is no depth", () => {
    // @ts-expect-error a depth is a number of blocks, "safe" or "finalized"
    void Tx.wait(hash, { confirmations: "latest" });
  });
});

describe("types of Tx.receipt", () => {
  it("a receipt or none, from a node alone: it cannot be dropped, and is on no chain it says", () => {
    expectTypeOf(Tx.receipt(hash)).toEqualTypeOf<
      Effect.Effect<Option.Option<Receipt.Receipt>, Tx.Reverted<never> | Node, Transport.Transport>
    >();
  });

  it("the errors given type the reason of a revert, as for a wait", () => {
    const found = Tx.receipt(hash, { errors: Err.of([approve, deposit]) });
    expectTypeOf(found).toEqualTypeOf<
      Effect.Effect<
        Option.Option<Receipt.Receipt>,
        Tx.Reverted<OfVault> | Node,
        Transport.Transport
      >
    >();
    expectTypeOf<Tx.ReceiptOptions<[]>>().toEqualTypeOf<Pick<Tx.WaitOptions<[]>, "errors">>();
  });

  it("takes a hash, and waits for no depth", () => {
    // @ts-expect-error what was submitted is waited for: a receipt is of one hash
    void Tx.receipt(transactions);
    // @ts-expect-error nothing is waited for: there is no depth to ask
    void Tx.receipt(hash, { confirmations: 3 });
  });
});

describe("types of several sends in one Effect.all", () => {
  it("names what each can fail with, and what it needs", () => {
    // `Effect.all` expects effects of any failure: that is no reason for the failure to be `any`
    const both = Effect.all([
      Tx.send(approve),
      Tx.submit(approve),
      Tx.speedUp(transactions),
      Tx.cancel(transactions),
    ]);
    expectTypeOf<Effect.Error<typeof both>>().toEqualTypeOf<
      | Effect.Error<ReturnType<typeof Tx.send<typeof approve>>>
      | Effect.Error<ReturnType<typeof Tx.speedUp<never, never>>>
      | Effect.Error<ReturnType<typeof Tx.submit<typeof approve>>>
    >();
    expectTypeOf<Effect.Services<typeof both>>().toEqualTypeOf<
      Signer.Sender | Transport.Transport
    >();
  });

  it("adds what `onSigned` fails with and needs", () => {
    class NotSaved extends Err.make("NotSaved") {}
    const onSigned = () => Effect.fail(new NotSaved());
    const both = Effect.all({
      sent: Tx.send(approve, { onSigned }),
      submitted: Tx.submit(approve, { onSigned }),
    });
    expectTypeOf<NotSaved>().toExtend<Effect.Error<typeof both>>();
    expectTypeOf<Effect.Error<typeof both>>().not.toBeAny();
  });
});

describe("types of what is pending", () => {
  it("is written as text, and read back as a pending, as none, or as a failure", () => {
    expectTypeOf(Tx.toJson).toEqualTypeOf<(pending: Tx.Pending) => string>();
    expectTypeOf(Tx.fromJson).toEqualTypeOf<
      (text: string | null | undefined) => Effect.Effect<Option.Option<Tx.Pending>, Tx.Lost>
    >();
    // what local storage gives, and what a cookie gives
    expectTypeOf(Tx.fromJson).toBeCallableWith(null);
    expectTypeOf(Tx.fromJson).toBeCallableWith(undefined);
  });

  it("holds what each transaction went out with as the fields of a submit", () => {
    expectTypeOf<Tx.Transactions["fields"]>().toEqualTypeOf<ReadonlyArray<Tx.Fields> | undefined>();
    const [sent] = transactions.fields ?? [];
    // given back as it is: no cast, nothing to rebuild
    if (sent !== undefined) expectTypeOf(Tx.submit).toBeCallableWith(pay, { fields: sent });
  });
});

describe("Tx.isOutcome", () => {
  class TooMuch extends Err.make("TooMuch") {}
  const waiting: Effect.Effect<
    void,
    Tx.Reverted<TooMuch> | Tx.Dropped | Tx.Lost | Tx.Unsupported | Transport.Error,
    Transport.Transport
  > = Effect.never;

  it("narrows in Effect.catchIf, and takes both ends out of the failures", () => {
    const left = waiting.pipe(
      Effect.catchIf(Tx.isOutcome, (error) => {
        expectTypeOf(error._tag).toEqualTypeOf<"TxReverted" | "TxDropped">();
        if (error._tag === "TxReverted") {
          expectTypeOf(error.reason).toEqualTypeOf<TooMuch | Revert.Revert | Tx.Unexplained>();
        }
        return Effect.void;
      }),
    );
    expectTypeOf<Effect.Error<typeof left>>().toEqualTypeOf<
      Tx.Lost | Tx.Unsupported | Transport.Error
    >();
  });

  it("narrows in an if, a value of any type included", () => {
    const said = (error: unknown) => (Tx.isOutcome(error) ? error._tag : undefined);
    expectTypeOf(said).returns.toEqualTypeOf<
      "TxReverted" | "TxDropped" | "DepositMissing" | "DepositUndelivered" | undefined
    >();
    const other = (error: Tx.Dropped | Tx.Lost) => (Tx.isOutcome(error) ? undefined : error);
    expectTypeOf(other).returns.toEqualTypeOf<Tx.Lost | undefined>();
  });

  // `Effect.all` expects effects of anything, and what an option gives is not inferred from there
  it("Tx.sendOnce, several at a time: each failure and each requirement is named", () => {
    const both = Effect.all([
      Tx.sendOnce(approve, { key: "a" }),
      Tx.sendOnce(deposit, { key: "b" }),
    ]);
    const one = Tx.sendOnce([approve, deposit], { key: "a" });
    expectTypeOf<Effect.Error<typeof both>>().not.toBeAny();
    expectTypeOf<Effect.Services<typeof both>>().not.toBeAny();
    expectTypeOf<Effect.Error<typeof both>>().toEqualTypeOf<Effect.Error<typeof one>>();
    expectTypeOf<Effect.Services<typeof both>>().toEqualTypeOf<
      Tx.Once | Signer.Sender | Transport.Transport
    >();
  });
});

describe("Tx.preconfirmed", () => {
  it("gives one for a hash, a list for a pending, and asks a signer for a handle alone", () => {
    const one = Tx.preconfirmed(hash);
    expectTypeOf(one).toEqualTypeOf<
      Effect.Effect<Tx.Preconfirmed, Tx.Unsupported | Transport.Error, Transport.Transport>
    >();
    expectTypeOf(Tx.preconfirmed(transactions, { every: "1 second" })).toEqualTypeOf<
      Effect.Effect<
        ReadonlyArray<Tx.Preconfirmed>,
        Tx.Unsupported | Transport.UnknownChain | Transport.Error,
        Transport.Transport
      >
    >();
    expectTypeOf(Tx.submit(pay).pipe(Effect.flatMap(Tx.preconfirmed))).toExtend<
      Effect.Effect<ReadonlyArray<Tx.Preconfirmed>, unknown, Signer.Sender | Transport.Transport>
    >();
  });

  it("is no receipt: nothing that takes one takes it", () => {
    const early = {} as Tx.Preconfirmed;
    expectTypeOf(early).not.toExtend<Tx.Receipt>();
    expectTypeOf<Tx.Receipt>().not.toEqualTypeOf<Tx.Preconfirmed>();
    // each public function of a receipt
    expectTypeOf(early).not.toExtend<Parameters<typeof Deploy.deployed>[0]>();
    expectTypeOf(early).not.toExtend<Parameters<typeof Fee.paid>[0]>();
    expectTypeOf(early).not.toExtend<Parameters<typeof UserOperation.logs>[0]>();
    expectTypeOf<[Tx.Preconfirmed]>().not.toExtend<Tx.Reverted["receipts"]>();
  });
});
