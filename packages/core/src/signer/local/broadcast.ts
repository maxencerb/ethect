import { Context } from "effect";
import { ask } from "../../internal/ask.ts";
import { sendRawTransaction } from "../../rpc/namespaces/eth/sending.ts";
import type * as Tx from "../../tx/Tx.ts";

// Its type is declared in the file of its module, `Tx`, which gives the value under that name.
export type Broadcast = Tx.Broadcast;

export const Broadcast: Context.Reference<Broadcast> = Context.Reference<Broadcast>(
  "@ethect/core/Tx/Broadcast",
  { defaultValue: () => ({ send: (raw) => ask(sendRawTransaction(raw)) }) },
);
