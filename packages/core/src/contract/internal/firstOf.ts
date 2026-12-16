/**
 * Functions that give the same information, read as one: the answer of the first that answers.
 * The asset under a wrapper is `asset()` under an ERC-4626 vault, `underlying()` under a
 * Compound market, `UNDERLYING_ASSET_ADDRESS()` under an Aave token. Shipped only by a program
 * that imports `Fn.firstOf`.
 */
import { Cause, Effect, Exit, Result } from "effect";
import { bytesOf } from "../../abi/codec/hex.ts";
import { decodeParameters } from "../../abi/codec/parameters.ts";
import type { Request } from "../../call/Call.ts";
import type { Sink } from "../../call/cache/configuration.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Fn from "../Fn.ts";
import { define } from "./define.ts";
import { type Ask, decodeOutput, encodeInput, TypeId } from "./function.ts";

/** One function asked: the bytes it answered, or why it gave none. */
type Outcome = Exit.Exit<Hex.Hex, unknown>;

/** The function a search ended on, what it gave, and whether that is an answer. */
type Found = readonly [index: number, outcome: Outcome, answered: boolean];

/** Whether an outcome is a failure of the node, not of the contract: it fails the read. */
const ofNode = (outcome: Outcome): boolean =>
  Exit.isFailure(outcome) &&
  (outcome.cause.reasons.find(Cause.isFailReason)?.error as { readonly _tag?: unknown } | undefined)
    ?._tag !== "RevertUnknown";

/**
 * Makes a function of functions: its name, selector and arguments are the first's, and the
 * bytes a read of it keeps are the place of the function that answered, then its answer, which
 * its outputs decode with that function. See `Fn.firstOf`.
 */
export const firstOf = (
  functions: ReadonlyArray<Fn.Any>,
  options: {
    readonly ask?: "together" | "inTurn" | undefined;
    readonly cache?: object | undefined;
  },
): Fn.Any => {
  const first = functions[0]!;
  const { inputs } = first[TypeId];
  const errors = [...new Set(functions.flatMap((fn) => fn[TypeId].errors))];
  const every = functions.map((_, index) => index);
  /** The function that answered at an address, by memory: per chain, or per transport. */
  const remembered = new WeakMap<object, Map<string, number>>();

  /** The request of each function: the arguments of the first's, encoded for each. */
  const requestsOf = (request: Request): ReadonlyArray<Result.Result<Request, unknown>> => {
    const args = Result.flatMap(bytesOf(`0x${request.data.slice(10)}`), (bytes) =>
      decodeParameters(inputs, bytes),
    );
    const { weight: _, ...plain } = request;
    return functions.map((fn, index) => {
      if (index === 0) return Result.succeed(request);
      const gas = fn[TypeId].rules.gas;
      return Result.map(
        Result.flatMap(args, (values) => encodeInput(fn, values)),
        (data): Request => ({ ...plain, data, ...(gas !== undefined && { weight: gas }) }),
      );
    });
  };

  /**
   * The functions at `places`, asked together or in turn: the first in order that answers. A
   * failure of the node before it fails the search; with no answer, it ends on the last.
   */
  const search = (
    request: Request,
    sink: Sink,
    places: ReadonlyArray<number>,
  ): Effect.Effect<Found, unknown, any> => {
    const requests = requestsOf(request);
    const asked = (index: number): Effect.Effect<Outcome, never, any> => {
      const one = requests[index]!;
      return Result.isSuccess(one)
        ? Effect.exit(sink(one.success))
        : Effect.succeed(Exit.fail(one.failure));
    };
    /** What one gave: a failure of the node, an answer, or neither. */
    const judged = (index: number, outcome: Outcome): Exit.Exit<Found, unknown> =>
      ofNode(outcome)
        ? (outcome as Exit.Exit<never, unknown>)
        : Exit.succeed([
            index,
            outcome,
            Exit.isSuccess(outcome) &&
              Result.isSuccess(decodeOutput(functions[index]!, outcome.value, request.to)),
          ]);
    if (options.ask === "inTurn") {
      const from = (at: number): Effect.Effect<Found, unknown, any> =>
        Effect.flatMap(asked(places[at]!), (outcome) =>
          Effect.flatMap(judged(places[at]!, outcome), (found) =>
            found[2] || at === places.length - 1 ? Effect.succeed(found) : from(at + 1),
          ),
        );
      return from(0);
    }
    return Effect.flatMap(
      Effect.forEach(places, asked, { concurrency: "unbounded" }),
      (outcomes) => {
        let found: Exit.Exit<Found, unknown> = Exit.succeed([0, Exit.succeed("0x"), false]);
        for (let at = 0; at < places.length; at++) {
          found = judged(places[at]!, outcomes[at]!);
          if (Exit.isFailure(found) || found.value[2]) return found;
        }
        return found;
      },
    );
  };

  /** What a read keeps of a search: the bytes of the one that answered, or the last's failure. */
  const settled = ([index, outcome]: Found): Effect.Effect<Hex.Hex, unknown> =>
    Exit.isSuccess(outcome)
      ? Effect.succeed<Hex.Hex>(`0x${index.toString(16).padStart(2, "0")}${outcome.value.slice(2)}`)
      : (outcome as Exit.Exit<never, unknown>);

  const ask: Ask = (request, sink, memory) => {
    const where = request.to?.toLowerCase() ?? "";
    const known = memory === undefined ? undefined : remembered.get(memory);
    const one = known?.get(where);
    const everyOne = Effect.flatMap(search(request, sink, every), (found) => {
      if (found[2] && memory !== undefined) {
        if (known === undefined) remembered.set(memory, new Map([[where, found[0]]]));
        else known.set(where, found[0]);
      }
      return settled(found);
    });
    if (one === undefined) return everyOne;
    // the one that answered there, alone: all again when it gives no answer
    return Effect.flatMap(search(request, sink, [one]), (found) => {
      if (found[2]) return settled(found);
      known!.delete(where);
      return everyOne;
    });
  };

  return define("view", first.name, {
    inputs,
    outputs: {
      ...first[TypeId].outputs,
      decode: (data, to) =>
        decodeOutput(
          functions[Number.parseInt(data.slice(2, 4), 16)] ?? first,
          `0x${data.slice(4)}`,
          to,
        ),
    },
    errors,
    ask,
    // always a memory of its own (decision 31): with no `cache`, it keeps no answer. It stands
    // alone: under its first function's key it keeps what another answered (decision 34)
    rules: Object.freeze({ cache: options.cache ?? {}, errors, store: false as const }),
  });
};
