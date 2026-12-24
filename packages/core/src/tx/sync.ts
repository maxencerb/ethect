/**
 * A send whose answer is the receipt: `eth_sendRawTransactionSync` (EIP-7966), for `Tx.sync`.
 *
 * ```text
 * eth_sendRawTransactionSync(raw, within)
 *   the receipt                     the receipt
 *   not mined in that time (4)      nothing: the node has it, and a wait goes on
 *   no such method, or the wrong    eth_sendRawTransaction at once, and nothing. The transport
 *   params                          remembers it: the next send does not ask
 *   anything else                   the failure, which signer/local/deliver.ts reads
 * ```
 */
import { Duration, Effect, Option } from "effect";
import { perTransport } from "../internal/perTransport.ts";
import type { Synced } from "../internal/synced.ts";
import { refused } from "../internal/unserved.ts";
import type * as Hex from "../primitives/Hex.ts";
import { sendRawTransaction, sendRawTransactionSync } from "../rpc/namespaces/eth/sending.ts";
import { Apart } from "../transport/apart.ts";
import * as Transport from "../transport/service.ts";
import { Timeout } from "../transport/timeout.ts";

/** What a node has on top of that for its answer to arrive. */
const TO_ARRIVE = Duration.seconds(10);

/** Whether the node of a transport does not have the method. */
const nodes = perTransport(() => ({ isWithout: false }));

/** How bytes are sent when the node may hold its answer for that long. None for no time at all. */
export const heldFor = (input: Duration.Input): Synced["first"] => {
  const within = Option.getOrElse(Duration.fromInput(input), () => Duration.zero);
  if (Duration.isZero(within)) return undefined;
  // with no limit, the one of the node holds
  const most = Duration.isFinite(within) ? ([Math.ceil(Duration.toMillis(within))] as const) : [];
  return (raw: Hex.Hex) =>
    Transport.Transport.use((transport) => {
      const node = nodes(transport);
      const alone = Effect.as(sendRawTransaction(raw), undefined);
      if (node.isWithout) return alone;
      return sendRawTransactionSync(raw, ...most).pipe(
        // in a batch, the answers beside it would come as late as this one
        Effect.provideService(Apart, true),
        // the limit of the transport is for a node that is silent: this one is asked to wait
        Effect.provideService(Timeout, Duration.sum(within, TO_ARRIVE)),
        Effect.catchTag("RpcError", (error) => {
          if (error.reason._tag === "TransactionNotMinedInTime") return Effect.undefined;
          if (!refused(error)) return Effect.fail(error);
          node.isWithout = true;
          return alone;
        }),
      );
    });
};
