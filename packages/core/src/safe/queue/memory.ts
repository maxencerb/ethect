/** A queue in the memory of a program: a transaction per hash, with the signatures it was given. */
import { Effect, Layer, Ref } from "effect";
import { SafeQueueError } from "../../internal/safeError.ts";
import type { Entry } from "../SafeQueue.ts";
import { SafeQueue } from "./service.ts";

/** What tells a transaction from any other. */
const keyOf = ({ safe, chainId, safeTxHash }: Pick<Entry, "safe" | "chainId" | "safeTxHash">) =>
  `${chainId}:${safe}:${safeTxHash}`;

/** An entry with the signatures of owners it did not have. */
const joined = (known: Entry | undefined, given: Entry): Entry => {
  if (known === undefined) return given;
  const signed = new Set(known.confirmations.map(({ owner }) => owner));
  const more = given.confirmations.filter(({ owner }) => !signed.has(owner));
  return more.length === 0 ? known : { ...known, confirmations: [...known.confirmations, ...more] };
};

/** A queue that lasts as long as its layer. */
export const memory: Layer.Layer<SafeQueue> = Layer.effect(SafeQueue)(
  Effect.map(Ref.make<ReadonlyMap<string, Entry>>(new Map()), (kept) => ({
    put: (entry) =>
      Ref.update(kept, (entries) =>
        new Map(entries).set(keyOf(entry), joined(entries.get(keyOf(entry)), entry)),
      ),
    get: (of) =>
      Effect.flatMap(Ref.get(kept), (entries) => {
        const entry = entries.get(keyOf(of));
        return entry === undefined
          ? Effect.fail(
              new SafeQueueError({
                reason: "NotFound",
                message: `No transaction ${of.safeTxHash} was proposed for ${of.safe} in this program`,
              }),
            )
          : Effect.succeed(entry);
      }),
    waiting: ({ safe, chainId }) =>
      Effect.map(Ref.get(kept), (entries) =>
        [...entries.values()].filter((entry) => entry.safe === safe && entry.chainId === chainId),
      ),
  })),
);
