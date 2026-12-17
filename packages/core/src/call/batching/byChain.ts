/**
 * What the reader of `Eip1193.layer` learns of a chain through a wallet given for no chain,
 * which its user moves with no word: kept by the chain id the wallet is on, once that id is
 * sure. Another reader over such a wallet, as `Call.batching`'s, keeps it for no longer than a
 * group (`reader.ts`).
 *
 * ```text
 * a group with a read of the     eth_chainId first, shared with the groups that ask at once;
 * state that depends on ArbOS    then what is known of that chain. ArbSys is asked beside an
 * or the base fee, beside        eth_chainId of its own. What the group learns is its own,
 * other reads or under an        and kept for the chain when the wallet is sure to be on it
 * override                       still: ArbSys and that eth_chainId gave its id, or an
 *                                eth_chainId asked after the group gives it again
 * eth_chainId fails              the group learns for itself alone
 * any other group                nothing more, and nothing kept
 * ```
 */
import { Effect, Exit } from "effect";
import { ask } from "../../internal/ask.ts";
import { chainId } from "../../internal/chainId.ts";
import { chainId as ethChainId } from "../../rpc/namespaces/eth/client.ts";
import { readsFee } from "./aggregate.ts";
import type { Group } from "./group.ts";
import { dependsOnArbos } from "./inside.ts";
import type { Id } from "./known.ts";
import * as Memory from "./memory.ts";

/** The group that learns into `memory`, on the chain whose id is `id` when it was asked already. */
export type GroupFor = (memory: Memory.Memory, id?: Id) => Group;

/** The groups of a wallet given for no chain, from the group of a memory of what is known. */
export type Keyed = (groupFor: GroupFor) => Group;

/** The id of the chain the wallet is on now: asked of it, and shared with no one on the way. */
const now = ask(ethChainId());

/** What is learnt of a chain, kept by its id once the wallet is sure to be on it. */
export const byChain: Keyed = (groupFor) => {
  const memories = new Map<number, Memory.Memory>();

  /** What the group learnt, kept for the chain `id`. */
  const keep = (id: number, memory: Memory.Memory, learnt: ReadonlyArray<keyof Memory.Memory>) => {
    const kept = memories.get(id) ?? Memory.make(undefined);
    for (const fact of learnt)
      // the highest block Multicall3 did not answer at, whichever group found it
      if (fact === "absentUntil") Memory.missed(kept, memory.absentUntil!);
      else (kept as Record<typeof fact, unknown>)[fact] = memory[fact];
    memories.set(id, kept);
  };

  return (requests) => {
    // a read alone is the request it would be, unless an override makes it ask the chain
    const several = new Set(requests.map(({ to, data }) => `${to}${data}`)).size > 1;
    return requests.some(
      (request) =>
        (dependsOnArbos(request) || readsFee(request)) &&
        (several || request.stateOverride !== undefined || request.blockOverride !== undefined),
    )
      ? Effect.flatMap(Effect.exit(chainId), (said) => {
          // a wallet that cannot say where it is: the group learns for itself alone
          if (Exit.isFailure(said)) return groupFor(Memory.make(undefined))(requests);
          const id = said.value;
          const before = { ...(memories.get(id) ?? Memory.make(undefined)) };
          const memory = { ...before };
          // ArbSys is asked beside the id of the chain the wallet is on then: whether it is ArbOS
          // is of that chain, wherever the wallet was when the group began
          let probed: number | undefined;
          const beside = Effect.tap(now, (answer) => Effect.sync(() => void (probed = answer)));
          return Effect.tap(groupFor(memory, beside)(requests), () => {
            const learnt = (Object.keys(memory) as Array<keyof Memory.Memory>).filter(
              (fact) => memory[fact] !== before[fact],
            );
            // ArbSys that answers the id of the group proves the chain. Anything else may have
            // been learnt on the chain the wallet moved to since: an eth_chainId asked now says
            return learnt.every((fact) => fact === "arbos" && memory.arbos && probed === id)
              ? Effect.sync(() => keep(id, memory, learnt))
              : Effect.flatMap(Effect.exit(now), (after) =>
                  Effect.sync(() => {
                    if (Exit.isSuccess(after) && after.value === id) keep(id, memory, learnt);
                  }),
                );
          });
        })
      : groupFor(Memory.make(undefined))(requests);
  };
};
