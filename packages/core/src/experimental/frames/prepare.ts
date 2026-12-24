/**
 * A frame transaction, from the frames a program gives.
 *
 * ```text
 * rules     with nothing where something is missing: what cannot go fails here
 * together  eth_chainId, unless the transport says it
 *           eth_getTransactionCount(sender, "pending")
 *           the base fee of the latest block and eth_maxPriorityFeePerGas
 *           eth_simulateV1                                                        simulate.ts
 * maxFee    the most gas it can use × the most it pays for one: twice the base fee and the tip
 * rules     again, with what the node said
 * ```
 */
import { Effect } from "effect";
import { ask } from "../../internal/ask.ts";
import { chainId } from "../../internal/chainId.ts";
import type * as Address from "../../primitives/Address.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import type { Reverted } from "../../signer/Estimate.ts";
import * as Fees from "../../signer/local/fees.ts";
import type { Error, Transport } from "../../transport/service.ts";
import type { TxUnsupported } from "../../tx/errors.ts";
import type { Draft, Gas } from "../Frame.ts";
import type { Unsigned } from "../FrameTx.ts";
import type { Prover } from "../Prover.ts";
import type { FrameTxInvalid } from "./errors.ts";
import { most } from "./gas.ts";
import { check } from "./rules.ts";
import { limits } from "./simulate.ts";

/** What may be set, and is asked of the node otherwise. */
interface Set {
  readonly nonce?: bigint | undefined;
  readonly maxFee?: bigint | undefined;
  /** In place of `maxFee`: what it pays at most for one gas, of all it can use. */
  readonly maxFeePerGas?: bigint | undefined;
  readonly maxPriorityFeePerGas?: bigint | undefined;
}

/** The tip, and the most the transaction costs once it is known how much gas it can use. */
const feesOf = Effect.fnUntraced(function* (set: Set) {
  const market = yield* Fees.market;
  const { maxFee } = set;
  if (maxFee !== undefined) {
    return { tip: set.maxPriorityFeePerGas ?? (yield* market.tip), maxFee: () => maxFee };
  }
  const { maxFeePerGas, maxPriorityFeePerGas } = set;
  const fees = yield* Fees.of({ maxFeePerGas, maxPriorityFeePerGas }, market);
  const each = fees.maxFeePerGas ?? fees.gasPrice ?? 0n;
  return { tip: fees.maxPriorityFeePerGas ?? each, maxFee: (gas: bigint) => gas * each };
});

const nothing: Gas = { execution: 0n, state: 0n };

export const prepared: (
  transaction: Set & {
    readonly sender: Address.Address;
    readonly proofs: ReadonlyArray<Prover>;
    readonly frames: ReadonlyArray<Draft>;
  },
) => Effect.Effect<Unsigned, FrameTxInvalid | Reverted | TxUnsupported | Error, Transport> =
  Effect.fnUntraced(function* ({ sender, proofs, frames, ...set }) {
    const assemble = (known: Pick<Unsigned, "chainId" | "nonce">, gas: ReadonlyArray<Gas>) => ({
      ...known,
      sender,
      proofs,
      frames: frames.map((frame, index) => ({ ...frame, gas: gas[index]! })),
      maxFee: set.maxFee ?? 0n,
      maxPriorityFeePerGas: set.maxPriorityFeePerGas ?? 0n,
    });
    const draft = assemble(
      { chainId: 0, nonce: set.nonce ?? 0n },
      frames.map(({ gas }) => gas ?? nothing),
    );
    yield* Effect.fromResult(check(draft));
    const asked = yield* Effect.all(
      {
        chainId,
        nonce:
          set.nonce === undefined
            ? Effect.map(ask(getTransactionCount(sender, "pending")), BigInt)
            : Effect.succeed(set.nonce),
        fees: feesOf(set),
        gas: limits(sender, frames),
      },
      { concurrency: "unbounded" },
    );
    const transaction = assemble(asked, asked.gas);
    const { execution, state } = most(transaction);
    return yield* Effect.fromResult(
      check({
        ...transaction,
        maxFee: asked.fees.maxFee(execution + state),
        maxPriorityFeePerGas: asked.fees.tip,
      }),
    );
  });
