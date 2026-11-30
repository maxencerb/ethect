import { Context, type Effect } from "effect";
import { ask } from "../../internal/ask.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { sendRawTransaction } from "../../rpc/namespaces/eth/sending.ts";
import type * as Transport from "../../transport/service.ts";

/** How signed bytes reach the network. The default is `eth_sendRawTransaction` on the transport. */
export interface Broadcast {
  readonly send: (raw: Hex.Hex) => Effect.Effect<Hash.Hash, Transport.Error, Transport.Transport>;
}

export const Broadcast: Context.Reference<Broadcast> = Context.Reference<Broadcast>(
  "@ethect/core/Tx/Broadcast",
  { defaultValue: () => ({ send: (raw) => ask(sendRawTransaction(raw)) }) },
);
