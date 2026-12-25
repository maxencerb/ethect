/**
 * A send whose answer is the receipt: `eth_sendRawTransactionSync` (EIP-7966), for `Tx.sync`. What
 * its answer says of the transaction is read by signer/local/deliver.ts. Here is how long the node
 * may hold it, and that a node without the method is not asked for it again for 5 minutes.
 */
import { Duration, Effect, Option } from "effect";
import * as Now from "../internal/now.ts";
import { perTransport } from "../internal/perTransport.ts";
import type { Synced } from "../internal/synced.ts";
import { unserved } from "../internal/unserved.ts";
import type * as Hex from "../primitives/Hex.ts";
import { sendRawTransactionSync } from "../rpc/namespaces/eth/sending.ts";
import { Apart } from "../transport/apart.ts";
import * as Transport from "../transport/service.ts";
import { Timeout } from "../transport/timeout.ts";

/** What a node has on top of that for its answer to arrive. */
const TO_ARRIVE = Duration.seconds(10);

/** The longest a node may hold its answer: a silent one has as long. */
const MOST = Duration.minutes(2);

/** How long a node without the method is not asked for it, in milliseconds. */
const GOOD_FOR = 300_000;

/** Until when the node of a transport is not asked. */
const nodes = perTransport(() => ({ until: 0 }));

const without = Effect.fnUntraced(function* (node: { until: number }) {
  node.until = (yield* Now.now) + GOOD_FOR;
  yield* Effect.logDebug(
    "The node has no eth_sendRawTransactionSync: for 5 minutes, Tx.sync sends with eth_sendRawTransaction",
  );
});

/** How bytes are sent when the node may hold its answer for that long. None for no time at all. */
export const heldFor = (input: Duration.Input): Synced["first"] => {
  const given = Option.getOrElse(Duration.fromInput(input), () => Duration.zero);
  if (!Duration.isGreaterThan(given, Duration.zero)) return undefined;
  const within = Duration.min(given, MOST);
  return Effect.gen(function* () {
    const node = nodes(yield* Transport.Transport);
    if ((yield* Now.now) < node.until) return undefined;
    return (raw: Hex.Hex) =>
      sendRawTransactionSync(raw, Math.ceil(Duration.toMillis(within))).pipe(
        // in a batch, the answers beside it would come as late as this one
        Effect.provideService(Apart, true),
        // the limit of the transport is for a node that is silent: this one is asked to wait
        Effect.provideService(Timeout, Duration.sum(within, TO_ARRIVE)),
        Effect.tapError((error) => (unserved(error) ? without(node) : Effect.void)),
      );
  });
};
