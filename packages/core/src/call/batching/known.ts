/**
 * What a group has to know of its node before it asks it. Each is asked once,
 * with one small request, and remembered with the transport.
 *
 * ```text
 * is the chain ArbOS?            eth_call({ to: ArbSys, data: arbChainID(), gas }, "latest")
 *                                its chain id: yes. Nothing, or an error: no
 * does a call that offers a fee  eth_call of aggregate3([getBasefee()]), with a fee and the
 * see the true base fee?         override that pays for it
 *                                the fee it offered, or an error: no. Anything else: yes
 * ```
 */
import { Effect, Exit } from "effect";
import { chainId } from "../../internal/chainId.ts";
import type * as Address from "../../primitives/Address.ts";
import { call } from "../../rpc/namespaces/eth/execution.ts";
import type * as Transport from "../../transport/service.ts";
import type { Request } from "../Reader.ts";
import { aggregateOf, type Failure, FEE_CAP, unreached } from "./aggregate.ts";
import { ARB_CHAIN_ID, ARBSYS } from "./inside.ts";
import type * as Memory from "./memory.ts";

type Asked<E = never> = Effect.Effect<boolean, E, Transport.Transport>;

export interface Known {
  /** Whether the chain is ArbOS, when the node was asked already. */
  readonly isArbos: () => boolean | undefined;
  /**
   * Whether a contract of the chain sees the number of an L1 block: ArbSys
   * says the number of its own. It fails when the node could not be reached,
   * and nothing is remembered.
   */
  readonly arbos: Asked<Transport.Error>;
  /** Whether `fee`, a read of the base fee, gets the true one from a call that offers a fee. */
  readonly paid: (fee: Request) => Asked;
}

/** The gas of the call to ArbSys: where that address is another precompile, a call can use all it is given. */
const PROBE_GAS = 100_000n;

/** What is known of the node whose Multicall3 is at `address`, kept in `memory`. */
export const knownOf = (address: Address.Address, memory: Memory.Memory): Known => {
  const aggregate = aggregateOf(address);

  /**
   * What the node said is remembered: an error is an answer too, and says no.
   * A node that was not reached said nothing, and is asked again.
   */
  const learnt = (
    key: "arbos" | "paid",
    asked: Effect.Effect<boolean, Failure, Transport.Transport>,
  ): Asked<Transport.Error> =>
    Effect.suspend(() => {
      const known = memory[key];
      if (known !== undefined) return Effect.succeed(known);
      return asked.pipe(
        Effect.catchIf(
          (error): error is Exclude<Failure, Transport.Error> => !unreached(error),
          () => Effect.succeed(false),
        ),
        Effect.tap((answer) => Effect.sync(() => void (memory[key] = answer))),
      );
    });

  return {
    isArbos: () => memory.arbos,
    arbos: learnt(
      "arbos",
      Effect.map(
        Effect.all([chainId, call({ to: ARBSYS, data: ARB_CHAIN_ID, gas: PROBE_GAS }, "latest")], {
          concurrency: "unbounded",
        }),
        ([id, answer]) => answer.length === 66 && BigInt(answer) === BigInt(id),
      ),
    ),
    paid: (fee) =>
      learnt(
        "paid",
        Effect.suspend(() =>
          // the fee is paid from a balance that a state override sets
          memory.overrides === false
            ? Effect.succeed(false)
            : Effect.map(aggregate([fee], fee.block, true), (outcomes) => {
                const [seen] = outcomes ?? [];
                // a node that answers the fee it was offered does not say the base fee
                return (
                  seen !== undefined &&
                  Exit.isSuccess(seen) &&
                  seen.value.length === 66 &&
                  BigInt(seen.value) !== FEE_CAP
                );
              }),
        ),
      ).pipe(Effect.orElseSucceed(() => false)),
  };
};
