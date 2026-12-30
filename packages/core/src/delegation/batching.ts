/**
 * Several calls as one transaction: the account calls itself, and runs the code of the contract
 * it delegates to (EIP-7702).
 *
 * ```text
 * one call, calls that need not go as one, or an account whose key it does not hold
 *                                                the signer it is given, as it is
 * one call of the account to itself, with data   as it is too, by an account that runs the delegate:
 *                                                one without code delegates in it, and one that runs
 *                                                another contract is refused as for several calls
 * several calls as one
 *   the code of the account                      eth_getCode(from, "latest")
 *     that of the delegate                       a transaction to itself
 *     none                                       the same, and it delegates in it, once. By a signer
 *                                                that does not delegate: TxUnsupported Atomic
 *     anything else                              TxUnsupported Atomic. It is not replaced
 *   a delegation of the account is on its way,   it delegates again: the code may change before
 *   or this signer revoked the last one          the batch is mined, or the node may be behind
 *   the last change of this signer was to        TxUnsupported Atomic, as for one it runs already,
 *   another contract                             mined or not
 *   the delegate, once per chain                 beside the code of the account: eth_call of
 *                                                supportsExecutionMode for ERC-7821, eth_getCode
 *                                                for any other. No code: twice more, half a second
 *                                                apart, since a node may be behind
 * ```
 *
 * What it refuses with `Atomic`, `Tx.send` sends as one transaction per call under `"auto"`.
 *
 * Nothing this signer sends changes the code of the account between the moment a batch reads it and
 * the moment the batch is mined: see `turns.ts`.
 */
import { Context, Effect, Layer, Option, Predicate, Result, Schedule } from "effect";
import type * as Call from "../call/Call.ts";
import * as Encode from "../crypto/transaction/encode.ts";
import { ask } from "../internal/ask.ts";
import { listed } from "../internal/fields.ts";
import { asking, own, relaying } from "../internal/limit.ts";
import * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import { call } from "../rpc/namespaces/eth/execution.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import { Reverted } from "../signer/Estimate.ts";
import { ownOf } from "../signer/local/authorizations.ts";
import * as Counter from "../signer/local/counter.ts";
import { unknown } from "../signer/errors.ts";
import { hashed } from "../signer/local/signs.ts";
import * as Refusals from "../signer/refusals.ts";
import { Authorizer, type Digests, Sender, type Signer } from "../signer/service.ts";
import { delegable } from "../signer/undelegated.ts";
import type * as Transport from "../transport/service.ts";
import { TxUnsupported } from "../tx/errors.ts";
import type * as Tx from "../tx/Tx.ts";
import { encoded, opened, SUPPORTS, YES } from "./batch.ts";
import { fromCode, toCode } from "./code.ts";
import type { Delegate, Execution } from "./Delegation.ts";
import { delegating } from "./request.ts";
import * as Turns from "./turns.ts";

type Request = Parameters<Sender["Service"]["submit"]>[0];

const refused = (message: string) => new TxUnsupported({ reason: { _tag: "Atomic" }, message });

/**
 * Why calls cannot be one transaction of the account to itself, before the chain is asked anything.
 */
const problemOf = (
  { calls }: Request,
  to: Delegate,
  change: Turns.Change | undefined,
): string | undefined => {
  if (calls.some((call) => call.to === Address.zero)) {
    return "A call to the zero address cannot be one of several calls run as one: many accounts read it as a call to themselves";
  }
  return change !== undefined && change.delegate !== to.address
    ? `The calls would run through ${to.address}, and the account is asked to delegate to ${change.delegate}`
    : undefined;
};

/**
 * Whether the bytes of each call are what a transaction takes: nothing reads them again once
 * encoded.
 */
const encodable = (calls: ReadonlyArray<Call.Encoded>, chainId: number) =>
  Effect.forEach(
    calls,
    (call) =>
      hashed(
        Encode.encode({
          ...call,
          chainId,
          nonce: 0,
          gas: 0n,
          maxFeePerGas: 0n,
          maxPriorityFeePerGas: 0n,
        }),
      ),
    { discard: true },
  );

/** Whether an account can run a call: a deployment has no `to`. */
const isExecution = (call: Call.Encoded): call is Execution => call.to !== undefined;

/** A pending whose calls one transaction carries. */
const together = (pending: Tx.Pending): Tx.Pending =>
  pending._tag === "Transactions" ? { ...pending, atomic: true } : pending;

/** What an account that has code of its own, and not that of the delegate, says. */
const taken = (from: Address.Address, code: Hex.Hex, { address }: Delegate) =>
  refused(
    Option.match(fromCode(code), {
      onNone: () => `${from} is a contract: it runs no batch through ${address}`,
      onSome: (other) =>
        `${from} delegates to ${other} already, and not to ${address}: it is left as it is, since it may hold state and owners of its own. Tx.delegate or Delegation.set replaces it`,
    }),
  );

/**
 * The contract a request has the account take, by `Tx.delegate` or by an authorization in its
 * fields: the last one counts.
 */
const changeIn = ({ from, chainId, delegate, fields }: Request): Turns.Change | undefined => {
  const all = [fields].flat();
  for (const index of [...all.keys()].reverse()) {
    const { [index]: each = {} } = all;
    const { nonce } = each;
    // `Tx.delegate` signs after those of the first transaction
    if (index === 0 && delegate !== undefined) break;
    // what is wrong with a list is said by the signer
    const own = Result.getOrElse(ownOf(from, chainId, each), () => []).at(-1);
    if (own !== undefined) return { delegate: own.address, index, nonce };
  }
  return delegate && { delegate: delegate.address, index: 0, nonce: all[0]?.nonce };
};

/** The sender, with its batches run by the account through `delegate`. */
const through = (
  delegate: Delegate,
  sender: Sender["Service"],
  authorizer: Authorizer["Service"],
): Sender["Service"] => {
  const holds = (account: Address.Address) =>
    Effect.map(authorizer.accounts, (accounts) => accounts.includes(account));

  /** What the account takes the code of in the transaction: nothing when it runs it already. */
  const delegation = Effect.fnUntraced(function* ({ from, chainId, delegate: asked }: Request) {
    // `Tx.delegate` to the same contract: it is taken again, whatever the account runs
    if (asked !== undefined) return asked;
    const counter = yield* Counter.of(from, chainId);
    // it is taken again while the account may lose it: a call to an account without code succeeds
    const changes = yield* Counter.delegates(counter);
    const last = Turns.last(counter);
    // of its own changes this signer knows more than a node, which may be behind. Once mined, one
    // to the delegate is asked about all the same: another device may have the key
    const isKnown = last !== undefined && (changes || last !== delegate.address);
    const code = isKnown ? toCode(last) : yield* ask(getCode(from, "latest"));
    const runs = code.toLowerCase() === toCode(delegate.address);
    if (!runs && code !== "0x") return yield* taken(from, code, delegate);
    if (runs && !changes) return undefined;
    // the calls may still go one by one
    yield* delegable(sender, from, delegate.address, "sent").pipe(
      Effect.catchTag("TxUnsupported", ({ message }) => Effect.fail(refused(message))),
    );
    return delegating(authorizer, delegate.address)(from, chainId);
  });

  /** Sends one call of the account to itself, in which it takes the code of the delegate if asked. */
  const carried = Effect.fnUntraced(function* (request: Request, asked: Request["delegate"]) {
    const takes = asked !== undefined;
    return yield* Turns.batched(
      yield* Counter.of(request.from, request.chainId),
      { delegate: delegate.address, takes },
      asking(sender, "submit", takes ? { ...request, delegate: asked } : request),
    );
  });

  /** The chains where the delegate was found: it is asked for once on each. */
  const found = new Set<number>();
  /** Those where it was not: it is not waited for again. */
  const missed = new Set<number>();

  /**
   * Whether the delegate runs what it is sent. Many contracts take a function they do not have
   * and do nothing: the batch would succeed, and no call of it would have run.
   */
  const able = Effect.fnUntraced(function* (chainId: number, data: Hex.Hex) {
    if (found.has(chainId)) return;
    const { address: to } = delegate;
    const isAsked = data.startsWith(SUPPORTS.function);
    /** `undefined`: nothing answers there, or not yet. */
    const answer: Effect.Effect<boolean | undefined, Transport.Error, Transport.Transport> = isAsked
      ? ask(call({ to, data: SUPPORTS.data }, "latest")).pipe(
          Effect.map((said) => (said === "0x" ? undefined : said === YES)),
          Effect.catchReason("RpcError", "ExecutionReverted", () => Effect.succeed(false)),
        )
      : Effect.map(ask(getCode(to, "latest")), (code) =>
          code === "0x" ? undefined : Option.isNone(fromCode(code)),
        );
    // a node behind the others does not have the contract yet
    const runs = yield* Effect.repeat(answer, {
      while: Predicate.isUndefined,
      schedule: Schedule.spaced("500 millis"),
      times: missed.has(chainId) ? 0 : 2,
    });
    if (runs) {
      found.add(chainId);
      return;
    }
    missed.add(chainId);
    return yield* refused(
      isAsked
        ? `${to} on chain ${chainId} does not say that it runs a batch sent to execute(bytes32,bytes) (ERC-7821): supportsExecutionMode(bytes32) is not there, or says no. An account that delegates to it could run nothing and succeed`
        : `There is no contract at ${to} on chain ${chainId}: an account that delegates to it would run nothing`,
    );
  });

  /** The call of the account to itself that runs these calls. */
  const asOne = (calls: ReadonlyArray<Execution>) =>
    Effect.mapError(encoded(delegate, calls), ({ message }) => unknown(message));

  /**
   * One call of the account to itself, sent as it is. An account that runs another contract is
   * refused: many take a function they do not have, and do nothing.
   */
  const itself = Effect.fnUntraced(function* (request: Request, call: Execution) {
    const asked = yield* delegation(request);
    if (asked !== undefined) yield* able(request.chainId, yield* asOne([call]));
    return yield* carried(request, asked);
  });

  const batch = Effect.fnUntraced(function* (request: Request, change: Turns.Change | undefined) {
    const listing = listed(request.fields);
    if (listing !== undefined) return yield* listing;
    const { calls, chainId } = request;
    if (!calls.every(isExecution)) {
      return yield* refused(
        "A deployment cannot be one of several calls run as one: an account calls, and creates no contract",
      );
    }
    const problem = problemOf(request, delegate, change);
    if (problem !== undefined) return yield* refused(problem);
    yield* encodable(calls, chainId);
    const data = yield* asOne(calls);
    // asked together, and what the account runs is said first
    const [own, contract] = yield* Effect.all(
      [Effect.exit(delegation(request)), Effect.exit(able(chainId, data))],
      { concurrency: "unbounded" },
    );
    const asked = yield* own;
    yield* contract;
    const itself: Call.Encoded = { to: request.from, data, value: 0n };
    const pending = yield* carried({ ...request, calls: [itself] }, asked).pipe(
      relaying((left) => (left === "unnamed" ? left : together(left))),
      Effect.catchTag("EstimateReverted", ({ data: returned = "0x", cause }) =>
        Effect.fail(new Reverted({ ...opened(data, returned), ...(cause && { cause }) })),
      ),
      // the node leaves the authorization out, or takes none: the calls may still go one by one
      Effect.catchIf(
        (error) =>
          error._tag === "TxUnsupported"
            ? error.reason._tag === "Gas"
            : Refusals.isWithoutDelegation(error),
        ({ message }) => Effect.fail(refused(message)),
      ),
    );
    return together(pending);
  });

  return {
    ...sender,
    // no node is asked: whether the account can is found by the submit, which reads its code
    capabilities: (account, chainId) =>
      Effect.zipWith(sender.capabilities(account, chainId), holds(account), (can, holds) =>
        holds ? { ...can, atomic: "supported" as const } : can,
      ),
    submit: own((request) => {
      const { atomic, calls, chainId, from } = request;
      const [first] = calls;
      const isItself = first?.to === from && first.data !== "0x";
      const change = changeIn(request);
      const inTurn = (sending: ReturnType<Sender["Service"]["submit"]>) =>
        Effect.flatMap(Counter.of(from, chainId), (counter) =>
          change === undefined
            ? Turns.running(counter, sending)
            : Turns.changing(counter, change, sending),
        );
      // one call that names what the account runs is sent as it is
      if (calls.length > 1 ? !atomic : !isItself || change !== undefined) {
        const sending = asking(sender, "submit", request);
        return change === undefined ? sending : inTurn(sending);
      }
      return Effect.flatMap(holds(from), (holds) =>
        !holds
          ? asking(sender, "submit", request)
          : inTurn(
              calls.length > 1 ? batch(request, change) : itself(request, { ...first!, to: from }),
            ),
      );
    }),
  };
};

/** A signer that batches: what it was, with a sender of its own. */
type Batching<L extends Layer.Layer<Signer | Sender | Authorizer, any, any>> = Layer.Layer<
  Signer | Sender | Authorizer | Extract<Layer.Success<L>, Digests>,
  Layer.Error<L>,
  Layer.Services<L>
>;

export const batching =
  (delegate: Delegate) =>
  <L extends Layer.Layer<Signer | Sender | Authorizer, any, any>>(signer: L): Batching<L> =>
    Layer.effectContext(
      Effect.map(Layer.build(signer), (context) =>
        Context.add(
          context,
          Sender,
          through(delegate, Context.get(context, Sender), Context.get(context, Authorizer)),
        ),
      ),
    ) as never;
