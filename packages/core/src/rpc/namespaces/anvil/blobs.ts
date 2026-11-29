/** `anvil_` methods that read the blobs the node has seen. */
import { Schema } from "effect";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";

const NullOr = Schema.NullOr;

/** A blob the node has seen, by its versioned hash. */
export const getBlobByHash = Method.make<[versionedHash: _]>()(
  "anvil_getBlobByHash",
  [Hash.schema],
  NullOr(Hex.schema),
);

/** The blobs a transaction carried. */
export const getBlobsByTransactionHash = Method.make<[hash: _]>()(
  "anvil_getBlobsByTransactionHash",
  [Hash.schema],
  NullOr(Schema.Array(Hex.schema)),
);
