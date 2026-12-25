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
 *     none                                       the same, and it delegates in it, once
 *     anything else                              TxUnsupported Atomic. It is not replaced
 *   a delegation of the account is on its way    it delegates again: the code may change before
 *                                                the batch is mined. To another contract: TxUnsupported
 *                                                Atomic, as for one it runs already
 *   the delegate, once per chain                 beside the code of the account: eth_call of
 *                                                supportsExecutionMode for ERC-7821, eth_getCode
 *                                                for any other
 * ```
 *
 * What it refuses with `Atomic`, `Tx.send` sends as one transaction per call under `"auto"`.
 *
 * Nothing this signer sends changes the code of the account between the moment a batch reads it and
 * the moment the batch is out: see `turns.ts`.
 */
import { Context, Effect, Layer, Option, Result } from "effect";
import type * as Call from "../call/Call.ts";
import * as Encode from "../crypto/transaction/encode.ts";
import { ask } from "../internal/ask.ts";
import { listed } from "../internal/fields.ts";
import { leaves, relaying } from "../internal/limit.ts";
import * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import { call } from "../rpc/namespaces/eth/execution.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import { Reverted } from "../signer/Estimate.ts";
import { ownOf } from "../signer/local/authorizations.ts";
import * as Counter from "../signer/local/counter.ts";
import { failed, hashed } from "../signer/local/signs.ts";
import * as Refusals from "../signer/refusals.ts";
import { Authorizer, type Digests, Sender, type Signer } from "../signer/service.ts";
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
const problemOf = ({ calls, delegate }: Request, to: Delegate): string | undefined => {
  if (calls.some((call) => call.to === Address.zero)) {
    return "A call to the zero address cannot be one of several calls run as one: many accounts read it as a call to themselves";
  }
  return delegate !== undefined && delegate.address !== to.address
    ? `The calls would run through ${to.address}, and the account is asked to delegate to ${delegate.address}`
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

/** What the sender says of a call it sends as it is given. */
const itsOwn = relaying((left) => left);

/** What an account that has code of its own, and not that of the delegate, says. */
const taken = (from: Address.Address, code: Hex.Hex, { address }: Delegate) =>
  refused(
    Option.match(fromCode(code), {
      onNone: () => `${from} is a contract: it runs no batch through ${address}`,
      onSome: (other) =>
        `${from} delegates to ${other} already, and not to ${address}: it is left as it is, since it may hold state and owners of its own. Tx.delegate or Delegation.set replaces it`,
    }),
  );

/** The contract a request has the account take, when that is not for a batch: the last it names. */
const takenIn = ({ from, chainId, delegate, fields }: Request): Address.Address | undefined => {
  if (delegate !== undefined) return delegate.address;
  for (const each of [fields].flat().reverse()) {
    // what is wrong with a list is said by the signer
    const own = each && Result.getOrElse(ownOf(from, chainId, each), () => []);
    if (own?.length) return own.at(-1)!.address;
  }
  return undefined;
};

/** The sender, with its batches run by the account through `delegate`. */
const through = (
  delegate: Delegate,
  sender: Sender["Service"],
  authorizer: Authorizer["Service"],
): Sender["Service"] => {
  const holds = (account: Address.Address) =>
    Effect.map(authorizer.accounts, (accounts) => accounts.includes(account));
  const turns = Turns.make();

  /** Whether the account runs the code of the delegate already. One that runs other code fails. */
  const runs = Effect.fnUntraced(function* (from: Address.Address, known?: Address.Address) {
    const code = known === undefined ? yield* ask(getCode(from, "latest")) : toCode(known);
    if (code.toLowerCase() === toCode(delegate.address)) return true;
    return code === "0x" ? false : yield* taken(from, code, delegate);
  });

  /** What the account takes the code of in the transaction: nothing when it runs it already. */
  const delegation = Effect.fnUntraced(function* ({ from, chainId, delegate: asked }: Request) {
    // `Tx.delegate` to the same contract: it is taken again, whatever the account runs
    if (asked !== undefined) return asked;
    // and so it is while the account may lose it: a call to an account without code succeeds
    const counter = yield* Counter.of(from, chainId);
    const changes = yield* Counter.delegates(counter);
    return (yield* runs(from, changes ? turns.last(counter) : undefined)) && !changes
      ? undefined
      : delegating(authorizer, delegate.address)(from, chainId);
  });

  /** Sends one call of the account to itself, in which it takes the code of the delegate if asked. */
  const carried = Effect.fnUntraced(function* (request: Request, asked: Request["delegate"]) {
    if (asked === undefined) return yield* sender.submit(request);
    const pending = yield* sender.submit({ ...request, delegate: asked });
    turns.took(yield* Counter.of(request.from, request.chainId), asked.address);
    return pending;
  });

  /** The chains where the delegate was found: it is asked for once on each. */
  const found = new Set<number>();

  /**
   * Whether the delegate runs what it is sent. Many contracts take a function they do not have
   * and do nothing: the batch would succeed, and no call of it would have run.
   */
  const able = Effect.fnUntraced(function* (chainId: number, data: Hex.Hex) {
    if (found.has(chainId)) return;
    const { address: to } = delegate;
    if (data.startsWith(SUPPORTS.function)) {
      const answer = yield* ask(call({ to, data: SUPPORTS.data }, "latest")).pipe(
        Effect.catchReason("RpcError", "ExecutionReverted", () => Effect.succeed("0x")),
      );
      if (answer !== YES) {
        return yield* refused(
          `${to} on chain ${chainId} does not say that it runs a batch sent to execute(bytes32,bytes) (ERC-7821): supportsExecutionMode(bytes32) is not there, or says no. An account that delegates to it could run nothing and succeed`,
        );
      }
    } else {
      const code = yield* ask(getCode(to, "latest"));
      if (code === "0x" || Option.isSome(fromCode(code))) {
        return yield* refused(
          `There is no contract at ${to} on chain ${chainId}: an account that delegates to it would run nothing`,
        );
      }
    }
    found.add(chainId);
  });

  /** The call of the account to itself that runs these calls. */
  const asOne = (calls: ReadonlyArray<Execution>) =>
    Effect.mapError(encoded(delegate, calls), ({ message }) =>
      failed({ _tag: "Unknown" }, message),
    );

  /**
   * One call of the account to itself, sent as it is. An account that runs another contract is
   * refused: many take a function they do not have, and do nothing.
   */
  const itself = Effect.fnUntraced(function* (request: Request, call: Execution) {
    const asked = yield* delegation(request);
    if (asked !== undefined) yield* able(request.chainId, yield* asOne([call]));
    return yield* itsOwn(carried(request, asked));
  });

  const batch = Effect.fnUntraced(function* (request: Request) {
    const listing = listed(request.fields);
    if (listing !== undefined) return yield* listing;
    const { calls, chainId } = request;
    if (!calls.every(isExecution)) {
      return yield* refused(
        "A deployment cannot be one of several calls run as one: an account calls, and creates no contract",
      );
    }
    const problem = problemOf(request, delegate);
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
          error instanceof TxUnsupported
            ? error.reason._tag === "Gas"
            : asked !== undefined && Refusals.isWithoutDelegation(error),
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
    submit: (request) => {
      const { atomic, calls, chainId, from } = request;
      const [first] = calls;
      const isItself = first?.to === from && first.data !== "0x";
      // `Tx.delegate` around one call says what the account runs
      if (calls.length > 1 ? !atomic : !isItself || request.delegate !== undefined) {
        const takes = takenIn(request);
        return takes === undefined
          ? sender.submit(request)
          : Effect.flatMap(Counter.of(from, chainId), (counter) =>
              turns.changing(counter, takes, sender.submit(request)),
            );
      }
      return Effect.flatMap(holds(from), (holds) => {
        if (!holds) return sender.submit(request);
        const sending =
          calls.length > 1 ? batch(request) : itself(request, { ...first!, to: from });
        return Effect.andThen(
          leaves("nothing"),
          Effect.flatMap(Counter.of(from, chainId), (counter) => turns.running(counter, sending)),
        );
      });
    },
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
