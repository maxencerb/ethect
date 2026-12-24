import { Effect } from "effect";
import { useMemo } from "react";
import { type Address, Call, Erc20 } from "@ethect/core";
import type { Token } from "./contracts.ts";
import { useLive } from "./ethect.ts";
import { bestQuote, type Quote } from "./quote.ts";

export type Price =
  | { readonly status: "idle" | "loading" | "none" | "offline" }
  | { readonly status: "ready"; readonly quote: Quote };

/** The best price for an amount, asked again at each block. */
export const usePrice = (from: Token, to: Token, amountIn: bigint | undefined): Price => {
  const live = useLive(
    useMemo(
      () =>
        amountIn === undefined
          ? Effect.succeed<Price>({ status: "idle" })
          : bestQuote(from, to, amountIn).pipe(
              Effect.delay("250 millis"), // the user is still typing
              Effect.map((quote): Price =>
                quote === undefined ? { status: "none" } : { status: "ready", quote },
              ),
            ),
      [from, to, amountIn],
    ),
  );
  if (amountIn === undefined) return { status: "idle" };
  // What the price was before the node went silent is not what it is now.
  return live.offline ? { status: "offline" } : (live.value ?? { status: "loading" });
};

/** What an account holds of a token, or of ether. `undefined` until it is known. */
export const useBalance = (token: Token, account: Address.Address | undefined) =>
  useLive(
    useMemo(() => {
      if (account === undefined) return Effect.succeed(undefined);
      return token.native ? Call.balance(account) : Erc20(token.address).balanceOf(account);
    }, [token, account]),
  ).value;
