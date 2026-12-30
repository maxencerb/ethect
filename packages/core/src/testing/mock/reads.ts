/** How a mock answers the reads of contracts: one by one, and those that were merged into one. */
import { Effect, Predicate, Result } from "effect";
import { bytesOf } from "../../abi/codec/hex.ts";
import { array } from "../../abi/types/array.ts";
import { bool } from "../../abi/types/elementary.ts";
import { address, bytes } from "../../abi/types/hex.ts";
import { tuple } from "../../abi/types/tuple.ts";
import * as Err from "../../contract/Err.ts";
import * as Fn from "../../contract/Fn.ts";
import { decodeInput } from "../../contract/internal/function.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { type Failure, type Handler, scoped } from "./handlers.ts";

/** Which calls of a function a handler answers. */
export interface ReadOptions {
  /**
   * The contract that is read. A read of another one fails, as one that nothing answers: a program
   * that asks the wrong contract does not pass. `"any"` answers for every contract.
   */
  readonly at: Address.Address | "any";
}

/** What `eth_call` is asked, as it is on the wire. */
interface Asked {
  readonly to: string | undefined;
  readonly data: Hex.Hex;
}

const askedOf = (params: unknown): Asked => {
  const [call] = (Array.isArray(params) ? params : []) as ReadonlyArray<
    { readonly to?: string; readonly data?: Hex.Hex; readonly input?: Hex.Hex } | undefined
  >;
  return { to: call?.to?.toLowerCase(), data: call?.input ?? call?.data ?? "0x" };
};

/** The answer to a read that no handler is for. It says which one, for the test to add it. */
const unanswered = ({ to, data }: Asked): Failure => ({
  code: 4200,
  message: `Unsupported read: no handler answers ${data.slice(0, 10)} at ${to ?? "no address"}. Answer the function that has this selector with MockProvider.read`,
});

/** What a call that reverts with `error` is answered with. */
const revertedWith = (error: Parameters<typeof Err.encode>[0]) =>
  Effect.flatMap(Effect.orDie(Err.encode(error)), (data) =>
    Effect.fail<Failure>({ code: 3, message: "execution reverted", data }),
  );

/**
 * Answers the reads of a function: `respond` takes its arguments and gives what it returns. It is
 * asked for a read made alone and for one that was merged with others.
 *
 * An error of the contract that `respond` fails with is what the call reverts with. The block, the
 * sender and the overrides of the read are not looked at: use `handler(Eth.call, …)` for those.
 *
 * ```ts
 * MockProvider.read(Erc20.balanceOf, (owner) => Effect.succeed(owner === alice ? 7n : 0n), {
 *   at: USDC,
 * });
 * ```
 */
export const read = <Args extends ReadonlyArray<unknown>, A, E, F>(
  fn: Fn.Fn<string, Args, A, E, Fn.Mutability, F>,
  respond: (...args: Args) => Effect.Effect<NoInfer<A>, NoInfer<E> | Failure>,
  { at }: ReadOptions,
): Handler => {
  const to = at === "any" ? undefined : at.toLowerCase();
  const accepts = (params: unknown) => {
    const asked = askedOf(params);
    return (
      asked.data.toLowerCase().startsWith(fn.selector) && (to === undefined || asked.to === to)
    );
  };
  const made: Handler = {
    method: "eth_call",
    accepts,
    respond: (params) => {
      const asked = askedOf(params);
      if (!accepts(params)) return Effect.fail(unanswered(asked));
      const args = Result.flatMap(bytesOf(asked.data), (data) => decodeInput(fn, data));
      // a contract given arguments it cannot read reverts with nothing to say
      if (Result.isFailure(args)) {
        return Effect.fail<Failure>({ code: 3, message: "execution reverted", data: "0x" });
      }
      return respond(...(args.success as unknown as Args)).pipe(
        Effect.catch((error) =>
          Predicate.hasProperty(error, "_tag")
            ? revertedWith(error as unknown as Parameters<typeof Err.encode>[0])
            : Effect.fail(error as Failure),
        ),
        Effect.flatMap((value) => Effect.orDie(Fn.encodeOutput(fn, value))),
      );
    },
  };
  return scoped(made, { selector: fn.selector, at: to });
};

/** The one function that merges reads: each says whether it may fail. */
const aggregate3 = Fn.payable("aggregate3", {
  inputs: [array(tuple([address, bool, bytes]))],
  outputs: array(tuple([bool, bytes])),
});

/** What answers a method from handlers: the first that accepts it, or what refuses it. */
export const answered = (handlers: ReadonlyArray<Handler>) => {
  const answer = (method: string, params: unknown): Effect.Effect<unknown, unknown> => {
    const named = handlers.filter((handler) => handler.method === method);
    const handler = named.find(({ accepts }) => accepts?.(params) ?? true);
    if (handler !== undefined) return handler.respond(params);
    if (named[0] === undefined) {
      return Effect.fail<Failure>({
        code: 4200,
        message: `Unsupported method ${method}: no handler answers it. Those of MockProvider.node() answer what a send asks`,
      });
    }
    return method === "eth_call" && aggregated.accepts!(params)
      ? aggregated.respond(params)
      : named[0].respond(params);
  };

  /** Each call of a merged one, asked alone. One that nothing answers fails the whole of it. */
  const aggregated = read(
    aggregate3,
    (calls) =>
      Effect.forEach(calls, ([to, mayFail, data]) =>
        answer("eth_call", [{ to, data }]).pipe(
          Effect.map((returned) => [true, returned as Hex.Hex] as const),
          Effect.catchIf(
            (failure) => mayFail && (failure as Failure).code === 3,
            (failure) =>
              Effect.succeed([false, ((failure as Failure).data ?? "0x") as Hex.Hex] as const),
          ),
        ),
      ).pipe(Effect.mapError((failure) => failure as Failure)),
    { at: "any" },
  );
  return answer;
};
