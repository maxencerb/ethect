/**
 * What a group has to know of its node before it asks it. Each is asked once, with small
 * requests, and kept in the memory it is given: the memory of a transport. Through a wallet
 * given for no chain, one for a single group, which `Eip1193.layer`'s reader keeps by the chain
 * id the wallet is on when that id is sure (`byChain.ts`), and another reader drops
 * (`reader.ts`).
 *
 * ```text
 * is the chain ArbOS?            eth_getCode(ArbSys, "latest")
 *                                no code: no. Code: eth_call({ to: ArbSys, data: arbChainID(),
 *                                gas }, "latest"), which answers the chain id on ArbOS
 * does a call that offers a fee  eth_call of aggregate3([getBasefee()]), with a fee and the
 * see the true base fee?         override that pays for it
 *                                the fee it offered, or an error: no. Anything else: yes.
 *                                After an error, a plain eth_call at that block: a node that
 *                                refuses it too said nothing of the fee, and is asked again
 * ```
 */
import { Effect, Exit } from "effect";
import { ask } from "../../internal/ask.ts";
import { chainId } from "../../internal/chainId.ts";
import type * as Address from "../../primitives/Address.ts";
import { call } from "../../rpc/namespaces/eth/execution.ts";
import { getCode } from "../../rpc/namespaces/eth/state.ts";
import type * as Transport from "../../transport/service.ts";
import type { Request } from "../Reader.ts";
import { aggregateOf, FEE_CAP, refusalAt, unreached } from "./aggregate.ts";
import { ARB_CHAIN_ID, ARBSYS } from "./inside.ts";
import type * as Memory from "./memory.ts";

type Asked<E = never> = Effect.Effect<boolean, E, Transport.Transport>;

export interface Known {
  /** Whether the chain is ArbOS, when the node said so already. */
  readonly isArbos: () => boolean | undefined;
  /**
   * Whether a contract of the chain sees the number of an L1 block: ArbSys
   * says the number of its own. Only an answer of the node is one: when it
   * gives none, this fails with why, and nothing is remembered.
   */
  readonly arbos: Asked<Transport.Error>;
  /** Whether `fee`, a read of the base fee, gets the true one from a call that offers a fee. */
  readonly paid: (fee: Request) => Asked;
}

/** The gas of the call to ArbSys: at that address, another chain could have code that uses all it is given. */
const PROBE_GAS = 100_000n;

/** Asks the id of the chain a node is on. */
export type Id = Effect.Effect<number, Transport.Error, Transport.Transport>;

/**
 * Whether the chain is ArbOS. No code where ArbSys is: it is not. Code there:
 * it is when that code answers `id`, the id of the chain, to `arbChainID()`.
 */
const arbosOf = (id: Id): Asked<Transport.Error> =>
  Effect.gen(function* () {
    if ((yield* ask(getCode(ARBSYS, "latest"))) === "0x") return false;
    const [chain, answer] = yield* Effect.all(
      [id, ask(call({ to: ARBSYS, data: ARB_CHAIN_ID, gas: PROBE_GAS }, "latest"))],
      { concurrency: "unbounded" },
    );
    return answer.length === 66 && BigInt(answer) === BigInt(chain);
  }).pipe(
    // code that is not ArbSys does not know the question
    Effect.catchReason("RpcError", "ExecutionReverted", () => Effect.succeed(false)),
  );

/**
 * What is known of the node whose Multicall3 is at `address`, kept in `memory`. `id` asks the id
 * of its chain, beside ArbSys: as the transport gives it, unless the caller asks it otherwise.
 */
export const knownOf = (
  address: Address.Address,
  memory: Memory.Memory,
  id: Id = chainId,
): Known => {
  const aggregate = aggregateOf(address);

  /** An answer is kept. A failure is none: the node is asked again. */
  const learnt = <E>(key: "arbos" | "paid", asked: Asked<E>): Asked<E> =>
    Effect.suspend(() => {
      const known = memory[key];
      if (known !== undefined) return Effect.succeed(known);
      return Effect.tap(asked, (answer) => Effect.sync(() => void (memory[key] = answer)));
    });

  return {
    isArbos: () => memory.arbos,
    arbos: learnt("arbos", arbosOf(id)),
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
        ).pipe(
          // a node that refuses the request cannot be paid: that is an answer, and is kept. One
          // that runs no call at that block did not say it
          Effect.catchIf(
            (error) => !unreached(error),
            () =>
              Effect.flatMap(refusalAt(address, fee.block), (refusal) =>
                refusal === undefined ? Effect.succeed(false) : Effect.fail(refusal),
              ),
          ),
        ),
      ).pipe(Effect.orElseSucceed(() => false)),
  };
};
