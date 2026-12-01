import { Context, type Effect } from "effect";
import type { CodecError } from "../../errors/CodecError.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { sendRawTransaction } from "../../rpc/namespaces/eth/sending.ts";
import type * as Transport from "../../transport/service.ts";

/**
 * How signed bytes reach the network. The default is `eth_sendRawTransaction`
 * on the transport. `send` fails as a method of the JSON-RPC layer does, so
 * one written with such a method needs nothing more: the signer reads a
 * `CodecError` as it reads the two others.
 */
export interface Broadcast {
  readonly send: (
    raw: Hex.Hex,
  ) => Effect.Effect<Hash.Hash, Transport.Error | CodecError, Transport.Transport>;
}

export const Broadcast: Context.Reference<Broadcast> = Context.Reference<Broadcast>(
  "@ethect/core/Tx/Broadcast",
  { defaultValue: () => ({ send: sendRawTransaction }) },
);
