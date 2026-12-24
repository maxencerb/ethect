/**
 * Several calls as one transaction: the account calls itself, and runs the code of the contract
 * it delegates to (EIP-7702).
 *
 * ```text
 * one call, or calls that need not go as one     the signer it is given, as it is
 * several calls as one
 *   the code of the account                      eth_getCode(from, "latest")
 *     that of the delegate                       a transaction to itself
 *     none                                       the same, and it delegates in it, once
 *                                                eth_getCode(delegate): it is on this chain
 *     anything else                              TxUnsupported "atomic". It is not replaced
 * ```
 *
 * What it refuses with `"atomic"`, `Tx.send` sends as one transaction per call under `"auto"`.
 */
import { Context, Effect, Layer, Option } from "effect";
import type * as Call from "../call/Call.ts";
import * as Encode from "../crypto/transaction/encode.ts";
import { ask } from "../internal/ask.ts";
import * as Address from "../primitives/Address.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import { Reverted } from "../signer/Estimate.ts";
import { hashed } from "../signer/local/signs.ts";
import { Authorizer, type Digests, Sender, type Signer } from "../signer/service.ts";
import { TxUnsupported } from "../tx/errors.ts";
import { opened } from "./batch.ts";
import { fromCode, toCode } from "./code.ts";
import type { Delegate } from "./Delegation.ts";
import { delegating } from "./request.ts";

type Request = Parameters<Sender["Service"]["submit"]>[0];

const refused = (message: string) => new TxUnsupported({ reason: "atomic", message });

/** Why calls cannot be one transaction of the account to itself, before the chain is asked anything. */
const problemOf = ({ calls, delegate, fields }: Request, to: Delegate): string | undefined => {
  if (Array.isArray(fields)) {
    return "Several calls run as one are one transaction, and each call has transaction fields of its own: give one set for all of them";
  }
  if (calls.some((call) => call.to === undefined)) {
    return "A deployment cannot be one of several calls run as one: an account calls, and creates no contract";
  }
  if (calls.some((call) => call.to === Address.zero)) {
    return "A call to the zero address cannot be one of several calls run as one: many accounts read it as a call to themselves";
  }
  return delegate !== undefined && delegate.address !== to.address
    ? `The calls would run through ${to.address}, and the account is asked to delegate to ${delegate.address}`
    : undefined;
};

/** Whether the bytes of each call are what a transaction takes: nothing reads them again once encoded. */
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

/** What an account that has code of its own, and not that of the delegate, says. */
const taken = (from: Address.Address, code: `0x${string}`, { address }: Delegate) =>
  refused(
    Option.match(fromCode(code), {
      onNone: () => `${from} is a contract: it runs no batch through ${address}`,
      onSome: (other) =>
        `${from} delegates to ${other} already, and not to ${address}: it is left as it is, since it may hold state and owners of its own. Tx.delegate or Delegation.set replaces it`,
    }),
  );

/** The sender, with its batches run by the account through `delegate`. */
const through = (
  delegate: Delegate,
  sender: Sender["Service"],
  authorizer: Authorizer["Service"],
): Sender["Service"] => {
  const holds = (account: Address.Address) =>
    Effect.map(authorizer.accounts, (accounts) => accounts.includes(account));

  /** Whether the account runs the code of the delegate already. One that runs other code fails. */
  const runs = Effect.fnUntraced(function* (from: Address.Address) {
    const code = yield* ask(getCode(from, "latest"));
    if (code.toLowerCase() === toCode(delegate.address)) return true;
    if (code !== "0x") return yield* taken(from, code, delegate);
    if (yield* holds(from)) return false;
    return yield* refused(
      `${from} runs no code, and its signer signs no authorization: it cannot delegate to ${delegate.address}`,
    );
  });

  /** What the account takes the code of in the transaction: nothing when it runs it already. */
  const delegation = Effect.fnUntraced(function* ({ from, chainId, delegate: asked }: Request) {
    // `Tx.delegate` to the same contract: it is taken again, whatever the account runs
    if (asked === undefined && (yield* runs(from))) return undefined;
    if ((yield* ask(getCode(delegate.address, "latest"))) === "0x") {
      return yield* refused(
        `There is no contract at ${delegate.address} on chain ${chainId}: an account that delegates to it would run nothing`,
      );
    }
    return asked ?? delegating(authorizer, delegate.address)(from, chainId);
  });

  const batch = Effect.fnUntraced(function* (request: Request) {
    const problem = problemOf(request, delegate);
    if (problem !== undefined) return yield* refused(problem);
    const { calls } = request;
    yield* encodable(calls, request.chainId);
    const asked = yield* delegation(request);
    const data = delegate.encode(calls);
    const itself: Call.Encoded = { to: request.from, data, value: 0n };
    const pending = yield* sender
      .submit({ ...request, calls: [itself], ...(asked !== undefined && { delegate: asked }) })
      .pipe(
        Effect.catchTag("EstimateReverted", (found) =>
          Effect.fail(new Reverted({ ...opened(data, found.data ?? "0x") })),
        ),
      );
    return pending._tag === "Transactions" ? { ...pending, atomic: true as const } : pending;
  });

  return {
    ...sender,
    // no node is asked: whether the account can is found by the submit, which reads its code
    capabilities: (account, chainId) =>
      Effect.zipWith(sender.capabilities(account, chainId), holds(account), (can, holds) =>
        holds ? { ...can, atomic: "supported" as const } : can,
      ),
    submit: (request) =>
      request.atomic && request.calls.length > 1 ? batch(request) : sender.submit(request),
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
