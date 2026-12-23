import { useState } from "react";
import { Effect, Option } from "effect";
import { type Address, Tx } from "@ethect/core";
import { show } from "./amounts.ts";
import { deployment, run, useRun } from "./ethect.tsx";
import { messageOf, type SwapFailure } from "./messages.ts";
import { follow, type Order, type Progress, swap } from "./swap.ts";

export type SwapState =
  | { readonly status: "idle" }
  | { readonly status: "running"; readonly text: string }
  | { readonly status: "done" | "failed"; readonly text: string };

/** What was sent and is not mined yet, so that a reload does not lose it. */
const key = (account: Address.Address) => `swap:${account}`;

const waiting = {
  reset: "Resetting the old approval",
  approve: "Approving the token",
  sign: "Signing the permission",
  swap: "Swapping",
};

const textOf = ({ step, pending }: Progress) =>
  pending ? `${waiting[step]}…` : `${waiting[step]}: confirm in your wallet`;

export const useSwap = (account: Address.Address | undefined) => {
  const [state, setState] = useState<SwapState>({ status: "idle" });
  const failed = (failure: SwapFailure) =>
    Effect.sync(() => setState({ status: "failed", text: messageOf(failure) }));

  // A swap this account left on its way is followed again after a reload.
  useRun(() => {
    setState({ status: "idle" });
    const stored = Tx.fromJson(account && localStorage.getItem(key(account)));
    if (!account || Option.isNone(stored)) return Effect.void;
    setState({ status: "running", text: "Your last transaction is on its way…" });
    return follow(stored.value).pipe(
      Effect.map(() => setState({ status: "done", text: "Your last transaction is done." })),
      Effect.catch(failed),
      Effect.andThen(Effect.sync(() => localStorage.removeItem(key(account)))),
    );
  }, [account]);

  const start = (order: Order) => {
    if (!account) return;
    const report = (progress: Progress) =>
      Effect.sync(() => {
        setState({ status: "running", text: textOf(progress) });
        if (progress.pending) localStorage.setItem(key(account), Tx.toJson(progress.pending));
      });
    const { from, to, quote } = order;
    void run(
      swap(deployment, order, report).pipe(
        Effect.map((received) => {
          const sold = `${show(quote.amountIn, from.decimals)} ${from.symbol}`;
          const got = `${show(received, to.decimals)} ${to.symbol}`;
          setState({ status: "done", text: `Swapped ${sold} for ${got}.` });
        }),
        Effect.catch(failed),
        Effect.andThen(Effect.sync(() => localStorage.removeItem(key(account)))),
      ),
    );
  };

  return { state, start };
};
