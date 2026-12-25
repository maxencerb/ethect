/** A queue in the memory of a program: a transaction per hash, with the signatures it was given. */
import { Effect, Layer, Ref } from "effect";
import { SafeQueueError } from "../../internal/safeError.ts";
import type { Entry, Queued } from "../SafeQueue.ts";
import { SafeQueue } from "./service.ts";

/** What tells a transaction from any other. */
const keyOf = ({ safe, chainId, safeTxHash }: Pick<Entry, "safe" | "chainId" | "safeTxHash">) =>
  `${chainId}:${safe}:${safeTxHash}`;

type Confirmation = Entry["confirmations"][number];

/**
 * Whether what is kept says as much as what is given. The same signature may have been given as that
 * of a contract, which is not known before a node is asked: that of a key takes its place.
 */
export const has = (kept: Confirmation, given: Confirmation): boolean =>
  kept.contract !== true || given.contract === true;

const isSame = (one: Confirmation, other: Confirmation) =>
  one.owner === other.owner && one.signature === other.signature;

/**
 * An entry with the signatures it did not have, and what that did to it. Two of one owner are kept:
 * nothing here says which is theirs, and whoever reads them checks each one.
 */
const joined = (known: Entry | undefined, given: Entry): readonly [Queued, Entry] => {
  if (known === undefined) return ["Added", given];
  const more = given.confirmations.filter(
    (one) => !known.confirmations.some((kept) => isSame(kept, one) && has(kept, one)),
  );
  const rest = known.confirmations.filter((kept) => !more.some((one) => isSame(kept, one)));
  return more.length === 0
    ? ["Unchanged", known]
    : ["Signed", { ...known, confirmations: [...rest, ...more] }];
};

/** A queue that lasts as long as its layer. */
export const memory: Layer.Layer<SafeQueue> = Layer.effect(SafeQueue)(
  Effect.map(Ref.make<ReadonlyMap<string, Entry>>(new Map()), (kept) => ({
    put: (entry) =>
      Ref.modify(kept, (entries) => {
        const [queued, all] = joined(entries.get(keyOf(entry)), entry);
        return [queued, new Map(entries).set(keyOf(entry), all)];
      }),
    get: (of) =>
      Effect.flatMap(Ref.get(kept), (entries) => {
        const entry = entries.get(keyOf(of));
        return entry === undefined
          ? Effect.fail(
              new SafeQueueError({
                reason: { _tag: "NotFound" },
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
