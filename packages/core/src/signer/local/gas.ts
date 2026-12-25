/**
 * The gas limits of the transactions a local signer sends: what is set is used
 * as it is, and the node measures the rest, to which `Tx.GasMargin` is added.
 * A call that would revert is found here, before anything is signed.
 */
import { Effect, Option, Predicate } from "effect";
import type * as Call from "../../call/Call.ts";
import * as RpcError from "../../errors/RpcError.ts";
import { ask } from "../../internal/ask.ts";
import { lone } from "../../internal/beside.ts";
import { chargesLimit } from "../../internal/chargesLimit.ts";
import { set } from "../../internal/fields.ts";
import { failureOf, unmeasured } from "../../internal/halts.ts";
import * as OneBlock from "../../internal/oneBlock.ts";
import { refused, unserved } from "../../internal/unserved.ts";
import { type Address, zero } from "../../primitives/Address.ts";
import { estimateGas } from "../../rpc/namespaces/eth/execution.ts";
import type * as Simulate from "../../rpc/shapes/execution/Simulate.ts";
import type * as StateOverride from "../../rpc/shapes/execution/StateOverride.ts";
import type * as TransactionRequest from "../../rpc/shapes/execution/TransactionRequest.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import { room } from "../../tx/simulate/room.ts";
import type * as Tx from "../../tx/Tx.ts";
import { Reverted } from "../Estimate.ts";
import { isWithoutDelegation } from "../refusals.ts";
import { codeGas, unsigned } from "./authorizations.ts";
import type * as Fees from "./fees.ts";
import { added } from "./gasMargin.ts";

type Request = TransactionRequest.TransactionRequest;

/**
 * A call as a node runs it to measure it. Of the fields that were set, only three go with it: the
 * access list changes what the call costs, the authorizations what code it runs, and a contract
 * can read the names of the blobs.
 */
export const request = (
  from: Address,
  { to, data, value }: Call.Encoded,
  { accessList, authorizationList, blobVersionedHashes }: Tx.Fields,
): Request => ({
  from,
  data,
  value,
  ...(to === undefined ? {} : { to }),
  ...set({ accessList, authorizationList, blobVersionedHashes }),
});

const unapplied = () =>
  new TxUnsupported({
    reason: { _tag: "Gas" },
    message:
      "The node gives the same gas with the authorizations of the transaction and without them: it left them out. Set the gas, or use another node",
  });

/**
 * Geth's words for an account whose code starts as that of one that delegates, on a chain that does
 * not know what it is, such as Avalanche: it is run, and its first byte is no opcode.
 */
const RUN_AS_CODE = /\bopcode 0xef not defined\b/i;

/** What a node that takes no authorization says, or any other failure as it is. */
const untaken = <E extends { readonly _tag: string; readonly message: string }>(
  error: E,
): E | TxUnsupported =>
  isWithoutDelegation(error) || RUN_AS_CODE.test(error.message)
    ? new TxUnsupported({
        reason: { _tag: "Gas" },
        message: `The node takes no transaction with an authorization: no account delegates on this chain (EIP-7702), or not yet. It says: ${error.message}`,
      })
    : error;

/**
 * Halfway between the 25,000 that an authorization costs before Glamsterdam, and the 7,816 since. A
 * node may measure a few more: Geth stops when it is near enough.
 */
const HALFWAY = 16_408n;

/** A call that does nothing, from an address with no code to itself. */
const NOTHING: Request = { from: zero, to: zero };

/** The same with one authorization, which every chain passes over. */
const ONE: Request = { ...NOTHING, authorizationList: [unsigned(zero, 0)] };

/**
 * What `measure` gives for these calls, when the node read their authorizations. One that does
 * not know them says nothing and measures the call alone: too little gas, for code that did not
 * run. An authorization has a cost of its own, so the calls are measured without them too: the
 * same gas `used` in both is that node's.
 *
 * A call with much data pays by the byte (EIP-7623), whatever it does and carries. Its gas is the
 * same in both on any node, so one authorization is then measured with a call that does nothing.
 *
 * With what was measured comes the price of one authorization, which tells the rules of the chain.
 * It is asked for when it is needed, unless the calls said it.
 */
const authorized = <A, E extends { readonly _tag: string; readonly message: string }, R>(
  requests: ReadonlyArray<Request>,
  measure: (requests: ReadonlyArray<Request>) => Effect.Effect<A, E, R>,
  used: (measured: A, index: number) => bigint,
): Effect.Effect<
  readonly [measured: A, price: Effect.Effect<bigint, E, R>],
  E | TxUnsupported,
  R
> => {
  const price = Effect.map(
    Effect.all([measure([ONE]), measure([NOTHING])], { concurrency: "unbounded" }),
    ([one, none]) => used(one, 0) - used(none, 0),
  );
  const lists = requests.map(({ authorizationList = [] }) => authorizationList.length);
  if (lists.every((length) => length === 0)) {
    return Effect.map(measure(requests), (measured) => [measured, price]);
  }
  const without = requests.map((request): Request =>
    Object.fromEntries(Object.entries(request).filter(([name]) => name !== "authorizationList")),
  );
  return Effect.gen(function* () {
    const [measured, bare] = yield* Effect.all(
      // without the authorizations a call may well revert: that is no failure of this one
      [Effect.mapError(measure(requests), untaken), Effect.option(measure(without))],
      { concurrency: "unbounded" },
    );
    if (Option.isNone(bare)) return [measured, price] as const;
    const more = requests.map((_, index) => used(measured, index) - used(bare.value, index));
    if (more.some((gas, index) => gas === 0n && lists[index]! > 0)) {
      const known = yield* price;
      return known === 0n ? yield* unapplied() : ([measured, Effect.succeed(known)] as const);
    }
    // the price of one from before Glamsterdam. With less, the bytes of the call may hide a part
    const isPrice = requests.length === 1 && lists[0] === 1 && more[0]! > HALFWAY;
    return [measured, isPrice ? Effect.succeed(more[0]!) : price] as const;
  });
};

/**
 * What a node says that takes no state to pretend with a call to measure, as Scroll's does. The call
 * is not measured without it: an account that delegates in the transaction has its code from there
 * alone, since nothing is signed yet.
 */
const unpretended = <E extends Error>(error: E): E | TxUnsupported =>
  refused(error)
    ? new TxUnsupported({
        reason: { _tag: "Gas" },
        message: `The node measures no gas on a state that is pretended, such as that of an account that takes code in the same transaction. Set the gas, or use another node. It says: ${error.message}`,
      })
    : error;

/** What `eth_estimateGas` says of one call, on the state `under` changes: see {@link authorized}. */
const estimated = (
  from: Address,
  call: Call.Encoded,
  fields: Tx.Fields,
  under?: StateOverride.StateOverride,
) =>
  authorized(
    [request(from, call, fields)],
    ([asked]) =>
      under === undefined
        ? ask(estimateGas(asked!))
        : Effect.mapError(ask(estimateGas(asked!, "latest", under)), unpretended),
    (gas) => gas,
  );

/**
 * The gas of one call: the limit its fields set, or `eth_estimateGas`, with no
 * margin. A call that would revert fails with what the node answered.
 */
export const single = (
  from: Address,
  call: Call.Encoded,
  fields: Tx.Fields,
): Effect.Effect<bigint, TxUnsupported | Error, Transport> =>
  fields.gas !== undefined
    ? Effect.succeed(fields.gas)
    : Effect.map(estimated(from, call, fields), ([gas]) => gas);

/** What the gas of a call is: what it uses, and the limit it is sent with. */
export interface Measured {
  readonly used: bigint;
  /** What it uses beside that when the account has no code yet: `codeGas`. The limit has it. */
  readonly code: bigint;
  readonly limit: bigint;
}

/** A limit that was set: nothing says what is used of it. */
const fixed = (gas: bigint): Measured => ({ used: gas, code: 0n, limit: gas });

/** What bounds the gas of a transaction in the latest block, asked when it is needed. */
type BlockGas = Fees.Market["blockGas"];

/**
 * The gas limit of one call: the one its fields set, or what the node
 * estimates and the margin. It is measured on the state `under` changes, such as that of an account
 * that delegates in the transaction, which pays for the code it takes since Glamsterdam.
 */
export const alone: (
  from: Address,
  call: Call.Encoded,
  fields: Tx.Fields,
  blockGas: BlockGas,
  under?: StateOverride.StateOverride,
) => Effect.Effect<Measured, TxUnsupported | Error, Transport> = Effect.fnUntraced(
  function* (from, call, fields, blockGas, under) {
    if (fields.gas !== undefined) return fixed(fields.gas);
    const [used, price] = yield* estimated(from, call, fields, under);
    let code = codeGas(fields.authorizationList);
    if (code > 0n && (yield* blockGas)?.blockAccessListHash == null) {
      // the last block of a test node may be older than its rules. What it measures is not
      if ((yield* price) > HALFWAY) code = 0n;
    }
    return { used, code, limit: yield* added(used + code, blockGas) };
  },
);

/** They are not measured together, and each may still be measured alone. */
const unsupported = (why: string) =>
  new TxUnsupported({
    reason: { _tag: "Gas" },
    message: `The gas of several calls sent together is measured with eth_simulateV1, since a call may depend on the one before it: ${why}. Set the gas of each call, or send them one at a time`,
  });

/**
 * Refuses several calls whose gas would have to be measured together where nothing measures it: a
 * chain that charges for the limit, Monad, gives that limit as what each simulated call used.
 */
export const measurable = (
  chainId: number | undefined,
  fields: ReadonlyArray<Tx.Fields>,
): Effect.Effect<void, TxUnsupported> =>
  chargesLimit(chainId) && fields.length > 1 && fields.some(({ gas }) => gas === undefined)
    ? Effect.fail(unsupported("on this chain it gives the limit of a call as what the call used"))
    : Effect.void;

/** What one simulated call used, or why it failed. */
const usedBy = (
  block: Simulate.Simulate[number],
  call: Simulate.Call,
  index: number,
): Effect.Effect<bigint, Reverted | RpcError.RpcError> => {
  if (call.status === "success") return Effect.succeed(call.gasUsed);
  const returned = call.returnData === "0x" ? undefined : call.returnData;
  if (call.error === undefined) return Effect.fail(new Reverted({ call: index, data: returned }));
  const error = RpcError.fromWire(call.error);
  // nothing is known of one that had too little gas left, or that was not run
  const failure = OneBlock.isStarved(call, block) ? undefined : failureOf(error);
  return Effect.fail(
    failure === undefined
      ? error
      : new Reverted({ call: index, ...failure, data: failure.data ?? returned }),
  );
};

/** Several calls as a made-up block, on the state `under` changes. */
const blockOf = (
  requests: ReadonlyArray<Request>,
  under: StateOverride.StateOverride | undefined,
) => ({ calls: requests, ...(under !== undefined && { stateOverrides: under }) });

/** Several calls run by the node, each seeing the ones before it, in one made-up block. */
const simulated = (under: StateOverride.StateOverride | undefined) =>
  Effect.fnUntraced(function* (requests: ReadonlyArray<Request>) {
    const block = yield* OneBlock.run(blockOf(requests, under)).pipe(
      Effect.mapError((error) =>
        unserved(error) ? unsupported(`the node does not serve it (${error.message})`) : error,
      ),
    );
    if (block !== undefined) {
      yield* Effect.forEach(block.calls, (call, index) => usedBy(block, call, index), {
        discard: true,
      });
    }
    if (block?.calls.length !== requests.length) {
      return yield* unsupported("the node did not answer for each call");
    }
    return block;
  });

/** What several calls need, from one simulation of them all. */
const several = Effect.fnUntraced(function* (
  requests: ReadonlyArray<Request>,
  under: StateOverride.StateOverride | undefined,
) {
  const block = yield* authorized(
    requests,
    simulated(under),
    ({ calls }, index) => calls[index]!.gasUsed,
  ).pipe(Effect.map(([block]) => block));
  // on the state they were measured on, their authorizations with them
  const { calls, code, limits } = yield* room(blockOf(requests, under), block);
  const used = yield* Effect.forEach(calls, (call, index) => usedBy(block, call, index));
  return limits.map((limit, index): Measured => ({
    used: used[index]!,
    code: code[index]!,
    limit,
  }));
});

/**
 * Whether a call after the first carries authorizations, and its gas is not set. Calls refused
 * with `Gas` are tried one by one, which promises that each can be measured alone. That one may
 * not be: a node that leaves authorizations out would refuse it after the calls before it went out.
 */
const late = (fields: ReadonlyArray<Tx.Fields>): boolean =>
  fields.some(
    ({ authorizationList, gas }, index) =>
      index > 0 && authorizationList !== undefined && gas === undefined,
  );

/**
 * The gas of each call, in order: the limit its fields set, or what the node
 * measures, on the state `under` changes. Nothing is asked when every limit is
 * set.
 */
export const measure: (
  from: Address,
  calls: ReadonlyArray<Call.Encoded>,
  fields: ReadonlyArray<Tx.Fields>,
  blockGas: BlockGas,
  under?: StateOverride.StateOverride,
) => Effect.Effect<ReadonlyArray<Measured>, Reverted | TxUnsupported | Error, Transport> =
  Effect.fnUntraced(function* (from, calls, fields, blockGas, under) {
    const set = fields.map(({ gas }) => gas);
    if (set.every(Predicate.isNotUndefined)) return set.map(fixed);
    const [only] = calls;
    if (only !== undefined && calls.length === 1) {
      const gas = yield* alone(from, only, fields[0] ?? {}, blockGas, under).pipe(
        Effect.catchTag("RpcError", (error) => {
          const failure = unmeasured(error);
          return Effect.fail(
            failure === undefined ? error : lone(new Reverted({ call: 0, ...failure }), true),
          );
        }),
      );
      return [gas];
    }
    const asked = yield* several(
      calls.map((call, index) => request(from, call, fields[index] ?? {})),
      under,
    ).pipe(
      Effect.mapError((error) =>
        error instanceof TxUnsupported && late(fields)
          ? new TxUnsupported({ reason: { _tag: "Signing" }, message: error.message })
          : error,
      ),
    );
    return asked.map((gas, index) => {
      const limit = set[index];
      return limit === undefined ? gas : fixed(limit);
    });
  });

/** The gas limit of each call, in order: see {@link measure}. */
export const of = (
  from: Address,
  calls: ReadonlyArray<Call.Encoded>,
  fields: ReadonlyArray<Tx.Fields>,
  blockGas: BlockGas,
  under?: StateOverride.StateOverride,
) =>
  Effect.map(measure(from, calls, fields, blockGas, under), (gas) => gas.map(({ limit }) => limit));
