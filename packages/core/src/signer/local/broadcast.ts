import { Context, Effect } from "effect";
import { sendRawTransaction } from "../../rpc/namespaces/eth/sending.ts";
import type * as Tx from "../../tx/Tx.ts";

// Its type is declared in the file of its module, `Tx`, which gives the value under that name.
export type Broadcast = Tx.Broadcast;

export const Broadcast: Context.Reference<Broadcast> = Context.Reference<Broadcast>(
  "@ethect/core/Tx/Broadcast",
  { defaultValue: () => ({ send: sendRawTransaction }) },
);

/** Whether what is signed goes to the node of the transport. A program may send it elsewhere. */
export const toTheNode: Effect.Effect<boolean> = Effect.map(
  Broadcast,
  ({ send }) => send === sendRawTransaction,
);
