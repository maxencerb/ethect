/** `anvil_` methods about the node itself. */
import { Schema } from "effect";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";
import * as NodeInfo from "../../shapes/node/NodeInfo.ts";
import * as NodeMetadata from "../../shapes/node/NodeMetadata.ts";

const Null = Schema.Null;

/** How the node is set up: its head, hard fork and fees, and the endpoint it forks, if any. */
export const nodeInfo = Method.make()("anvil_nodeInfo", [], NodeInfo.schema);

/** What identifies the node: its version, chain and head, where it was forked, its snapshots. */
export const metadata = Method.make()("anvil_metadata", [], NodeMetadata.schema);

/** Turns the node's logging of requests on or off. */
export const setLoggingEnabled = Method.make<[enabled: _]>()(
  "anvil_setLoggingEnabled",
  [Schema.Boolean],
  Null,
);
