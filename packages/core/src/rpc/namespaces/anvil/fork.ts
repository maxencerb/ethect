/** `anvil_` methods that make the chain a fork of another. */
import { Schema } from "effect";
import { optional } from "../../../internal/schema.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const Null = Schema.Null;

/** Sets the endpoint the node forks from. */
export const setRpcUrl = Method.make<[url: _]>()("anvil_setRpcUrl", [Schema.String], Null);

/**
 * Starts the chain anew. Without options it is a fork no more; with them it
 * forks `jsonRpcUrl` (by default the endpoint set before) at `blockNumber`
 * (by default that endpoint's latest block).
 */
export const reset = Method.make<[options?: _]>()(
  "anvil_reset",
  [
    optional(
      Schema.Struct({
        jsonRpcUrl: optional(Schema.String),
        blockNumber: optional(Quantity.schema),
      }),
    ),
  ],
  Null,
);
