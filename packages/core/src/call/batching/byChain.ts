/**
 * What the reader of `Eip1193.layer` learns of a chain through a wallet given for no chain,
 * which its user moves with no word: kept by the chain id the wallet is on. Another reader over
 * such a wallet, as `Call.batching`'s, keeps it for no longer than a group (`reader.ts`).
 *
 * ```text
 * a group with a read of the     eth_chainId first, shared with the groups that ask at once;
 * state that depends on ArbOS    then what is known of that chain, or asked once for it
 * or the base fee
 * a read of it alone, with no    the request it would be: nothing more
 * override
 * any other group                nothing more, and nothing kept
 * ```
 */
import { Effect, Exit } from "effect";
import { chainId } from "../../internal/chainId.ts";
import type { Error } from "../../transport/service.ts";
import { readsFee } from "./aggregate.ts";
import type { Group } from "./group.ts";
import { dependsOnArbos } from "./inside.ts";
import * as Memory from "./memory.ts";

/** The groups of a wallet given for no chain, from the group of a memory of what is known. */
export type Keyed = (groupFor: (memory: Memory.Memory) => Group) => Group;

/** What is learnt of a chain, kept by its id: its memory, and the group that reads it. */
export const byChain: Keyed = (groupFor) => {
  const groups = new Map<number, Group>();
  return (requests) =>
    // a read alone is the request it would be, unless an override makes it ask the chain
    requests.some(
      (request) =>
        (dependsOnArbos(request) || readsFee(request)) &&
        (requests.length > 1 ||
          request.stateOverride !== undefined ||
          request.blockOverride !== undefined),
    )
      ? Effect.flatMap(Effect.exit(chainId), (id) => {
          // a wallet that cannot say where it is: every read of the group fails with why
          if (Exit.isFailure(id))
            return Effect.succeed(requests.map(() => id as Exit.Exit<never, Error>));
          let group = groups.get(id.value);
          if (group === undefined) groups.set(id.value, (group = groupFor(Memory.make(undefined))));
          return group(requests);
        })
      : groupFor(Memory.make(undefined))(requests);
};
