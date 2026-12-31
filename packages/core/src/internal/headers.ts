import { Schema } from "effect";
import * as Hash from "../primitives/Hash.ts";
import * as Method from "../rpc/Method.ts";
import * as BlockId from "../rpc/shapes/BlockId.ts";
import type { Codec } from "./codec.ts";
import type { _ } from "./names.ts";

/**
 * `eth_getBlockByHash` for the fields that `header` takes. The rest of the block is left unread: the
 * hashes of its transactions alone are hundreds.
 */
export const headerByHash = <Header extends Codec>(header: Header) =>
  Method.make<[blockHash: _, full: _]>()(
    "eth_getBlockByHash",
    [Hash.schema, Schema.Literal(false)],
    Schema.NullOr(header),
  );

/** `eth_getBlockByNumber`, as {@link headerByHash} is `eth_getBlockByHash`. */
export const headerByNumber = <Header extends Codec>(header: Header) =>
  Method.make<[block: _, full: _]>()(
    "eth_getBlockByNumber",
    [BlockId.numberOrTagSchema, Schema.Literal(false)],
    Schema.NullOr(header),
  );
