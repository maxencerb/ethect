/** The `net_` namespace: the node's place in the peer-to-peer network. */
import { Schema } from "effect";
import * as Method from "../Method.ts";
import * as Quantity from "../../primitives/Quantity.ts";

/** The network id. Usually, but not always, the chain id. */
export const version = Method.make()("net_version", [], Schema.FiniteFromString);

/** Whether the node accepts connections from peers. */
export const listening = Method.make()("net_listening", [], Schema.Boolean);

/** How many peers the node is connected to. */
export const peerCount = Method.make()("net_peerCount", [], Quantity.numberSchema);
