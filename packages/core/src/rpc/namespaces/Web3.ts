/** The `web3_` namespace: what software the node runs. */
import { Schema } from "effect";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import type { _ } from "../../internal/names.ts";
import * as Method from "../Method.ts";

/** The name and version of the node's client. */
export const clientVersion = Method.make()("web3_clientVersion", [], Schema.String);

/** The Keccak-256 hash of the given bytes, computed by the node. */
export const sha3 = Method.make<[data: _]>()("web3_sha3", [Hex.schema], Hash.schema);
