import { useState } from "react";
import { Effect, Schedule, Stream } from "effect";
import { type Address, Block, Call, Erc20 } from "@ethect/core";
import type { Token } from "./config.ts";
import { deployment, useRun } from "./ethect.tsx";
import { bestQuote, type Quote } from "./quote.ts";

export type QuoteState =
  | { readonly status: "idle" | "loading" | "none" }
  | { readonly status: "ready"; readonly quote: Quote }
  | { readonly status: "failed"; readonly message: string };

const unreachable = "The network cannot be reached. The price will come back with it.";

/** Reads again at each block. While the node does not answer, `failed` is told, and it goes on. */
const everyBlock = <A, E, R>(
  read: Effect.Effect<A, E, R>,
  show: (value: A) => void,
  failed: () => void,
) =>
  Block.watch.pipe(
    Stream.buffer({ capacity: 1, strategy: "sliding" }), // after a pause, the last block is enough
    Stream.runForEach(() => Effect.map(read, show)),
    Effect.tapError(() => Effect.sync(failed)),
    Effect.retry(Schedule.spaced("3 seconds")),
    Effect.orDie,
  );

/** The best price for an amount, asked again at each block. */
export const useQuote = (from: Token, to: Token, amountIn: bigint | undefined) => {
  const [state, setState] = useState<QuoteState>({ status: "idle" });
  useRun(() => {
    if (!amountIn) return Effect.sync(() => setState({ status: "idle" }));
    return Effect.sync(() => setState({ status: "loading" })).pipe(
      Effect.andThen(Effect.sleep("250 millis")), // the user is still typing
      Effect.andThen(
        everyBlock(
          bestQuote(deployment, from, to, amountIn),
          (quote) => setState(quote ? { status: "ready", quote } : { status: "none" }),
          () => setState({ status: "failed", message: unreachable }),
        ),
      ),
    );
  }, [from, to, amountIn]);
  return state;
};

/** What an account holds of a token, or of ether. `undefined` until it is known. */
export const useBalance = (token: Token, account: Address.Address | undefined) => {
  const [balance, setBalance] = useState<bigint>();
  useRun(() => {
    setBalance(undefined);
    if (!account) return Effect.void;
    const read = token.native ? Call.balance(account) : Erc20(token.address).balanceOf(account);
    return everyBlock(read, setBalance, () => setBalance(undefined));
  }, [token, account]);
  return balance;
};
