/**
 * Functions that give the same information, read as one: the answer of the first that answers.
 * The asset under a wrapper is `asset()` under an ERC-4626 vault, `underlying()` under a
 * Compound market, `UNDERLYING_ASSET_ADDRESS()` under an Aave token. Shipped only by a program
 * that imports `Fn.firstOf`.
 */
import { Cache, Cause, Context, Effect, Exit, Option, Result } from "effect";
import { bytesOf } from "../../abi/codec/hex.ts";
import { decodeParameters, unwrap } from "../../abi/codec/parameters.ts";
import type { Request } from "../../call/Call.ts";
import type { Sink } from "../../call/cache/configuration.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Fn from "../Fn.ts";
import { define } from "./define.ts";
import {
  type Ask,
  asked,
  decodeOutput,
  encodeInput,
  encodeOutput,
  failedIn,
  type Remembering,
  TypeId,
} from "./function.ts";

/** One function asked: the bytes it answered, or why it gave none. */
type Outcome = Exit.Exit<Hex.Hex, unknown>;

/** The function a search ended on, what it gave, and whether that is an answer. */
type Found = readonly [index: number, outcome: Outcome, answered: boolean];

/**
 * Whether an outcome fails the read where it stands: any failure but a revert. An `AbiError` does,
 * though it is none of the node, which `ofNode` of `call/cache/memory.ts` tells apart.
 */
const isFatal = (outcome: Outcome): boolean =>
  Exit.isFailure(outcome) &&
  (outcome.cause.reasons.find(Cause.isFailReason)?.error as { readonly _tag?: unknown } | undefined)
    ?._tag !== "RevertUnknown";

/**
 * Makes a function of functions: its name, selector and arguments are the first's. Its read
 * asks each function as itself, and gives its outputs the bytes of the one it ended on, marked
 * with its place: `<bytes>:<place>`, a form no node answers. Bytes a node answered, as
 * `Fn.decodeOutput` is given, are decoded with the first of the functions they fit. See `Fn.firstOf`.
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
  /**
   * The place of the function that answered at an address, by memory: per chain, or per
   * transport. It holds as many addresses as the memory keeps answers.
   */
  const remembered = new WeakMap<Remembering, Cache.Cache<string, number>>();
  const placesOf = Effect.fnUntraced(function* (memory: Remembering) {
    const known = remembered.get(memory);
    if (known !== undefined) return known;
    // `ask` fills it: nothing is looked up. A cache holds the context it is made in for as long
    // as it lives, so that of the first read is not given to it
    const places = yield* Cache.make<string, number>({
      capacity: memory.cache.capacity,
      lookup: () => Effect.never,
    }).pipe(Effect.updateContext(() => Context.empty()));
    remembered.set(memory, places);
    return places;
  });

  /**
   * The functions at `places`, asked together or in turn, each as itself: its own request, its
   * own weight, its own way of asking. The first in order that answers wins. A failure of the
   * node before it fails the search; with no answer, it ends on the last.
   */
  const search = (
    request: Request,
    sink: Sink,
    places: ReadonlyArray<number>,
  ): Effect.Effect<Found, unknown, any> => {
    // the arguments, read once from the request with the first's inputs
    const args = Result.flatMap(bytesOf(`0x${request.data.slice(10)}`), (bytes) =>
      decodeParameters(inputs, bytes),
    );
    const { weight: _, ...plain } = request;
    const ask = (index: number): Effect.Effect<Outcome, never, any> => {
      const fn = functions[index]!;
      const gas = fn[TypeId].rules.gas;
      // a function's calldata, encoded when it is asked; a failure to encode is its own
      const data =
        index === 0
          ? Result.succeed(request.data)
          : Result.flatMap(args, (values) => encodeInput(fn, values));
      return Result.isSuccess(data)
        ? Effect.exit(
            asked(
              fn,
              { ...plain, data: data.success, ...(gas !== undefined && { weight: gas }) },
              sink,
              undefined,
            ),
          )
        : Effect.succeed(Exit.fail(unwrap(data.failure)));
    };
    /** What one gave: a failure of the node, an answer, or neither. */
    const judged = (index: number, outcome: Outcome): Exit.Exit<Found, unknown> =>
      isFatal(outcome)
        ? (outcome as Exit.Exit<never, unknown>)
        : Exit.succeed([
            index,
            outcome,
            Exit.isSuccess(outcome) &&
              Result.isSuccess(decodeOutput(functions[index]!, outcome.value, request.to)),
          ]);
    if (options.ask === "inTurn") {
      const from = (at: number): Effect.Effect<Found, unknown, any> =>
        Effect.flatMap(ask(places[at]!), (outcome) =>
          Effect.flatMap(judged(places[at]!, outcome), (found) =>
            found[2] || at === places.length - 1 ? Effect.succeed(found) : from(at + 1),
          ),
        );
      return from(0);
    }
    return Effect.flatMap(Effect.forEach(places, ask, { concurrency: "unbounded" }), (outcomes) => {
      // there is one place at least
      let found!: Exit.Exit<Found, unknown>;
      for (let at = 0; at < places.length; at++) {
        found = judged(places[at]!, outcomes[at]!);
        if (Exit.isFailure(found) || found.value[2]) return found;
      }
      return found;
    });
  };

  /**
   * What a read is given of a search: the bytes of the one it ended on, marked with its place, so
   * that what the last one gave is decoded with its type alone, and fails as it does; or its
   * failure, which is then said to be of that function. No bytes stay `0x`, which `Fn.optional`
   * reads as `None`.
   */
  const settled = ([index, outcome]: Found): Effect.Effect<Hex.Hex, unknown> =>
    Exit.isSuccess(outcome)
      ? Effect.succeed<Hex.Hex>(outcome.value === "0x" ? "0x" : `${outcome.value}:${index}`)
      : Effect.mapError(outcome as Exit.Exit<never, object>, (revert) =>
          failedIn(functions[index]!, revert),
        );

  const ask: Ask = Effect.fnUntraced(function* (request, sink, memory) {
    if (memory === undefined) return yield* settled(yield* search(request, sink, every));
    const places = yield* placesOf(memory);
    const where = request.to?.toLowerCase() ?? "";
    // the one that answered there, alone: all again when it gives no answer
    const one = yield* Cache.getOption(places, where);
    if (Option.isSome(one)) {
      const found = yield* search(request, sink, [one.value]);
      if (found[2]) return yield* settled(found);
      yield* Cache.invalidate(places, where);
    }
    const found = yield* search(request, sink, every);
    if (found[2]) yield* Cache.set(places, where, found[0]);
    return yield* settled(found);
  });

  /**
   * The answer of a read, marked with its place, decoded with the function that gave it; bytes a
   * node answered, with the first function they fit, else as the last fails.
   */
  const decode = (data: Hex.Hex, to: Parameters<typeof decodeOutput>[2]) => {
    // the last mark is this one's: a Fn.firstOf among its functions marks its own before it. What
    // names none of its functions is no mark: it is text that is no bytes, which decodes with none
    const mark = data.lastIndexOf(":");
    const marked = mark === -1 ? undefined : functions[Number(data.slice(mark + 1))];
    if (marked !== undefined) return decodeOutput(marked, data.slice(0, mark) as Hex.Hex, to);
    let decoded = decodeOutput(first, data, to);
    for (let index = 1; index < functions.length && Result.isFailure(decoded); index++) {
      decoded = decodeOutput(functions[index]!, data, to);
    }
    return decoded;
  };

  /**
   * The bytes of an answer: those of the first function that can return it, else as the last fails.
   */
  const encode = (answer: unknown) => {
    let encoded = encodeOutput(first, answer);
    for (let index = 1; index < functions.length && Result.isFailure(encoded); index++) {
      encoded = encodeOutput(functions[index]!, answer);
    }
    return encoded;
  };

  return define("view", first.name, {
    known: first[TypeId].known,
    inputs,
    outputs: { ...first[TypeId].outputs, decode, encode },
    errors,
    ask,
    // always a memory of its own, which remembers who answered: with no `cache`, it keeps no
    // answer. It asks no store and writes none: its key is its first function's, and what it
    // keeps under it can be another's answer
    rules: Object.freeze({ cache: options.cache ?? {}, errors, store: false as const }),
  });
};
