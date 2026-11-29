/** The three entry points, and nothing else, as an application's resolver finds them. */
import * as Core from "@ethect/core";
import * as Rpc from "@ethect/core/rpc";
import * as Testing from "@ethect/core/testing";
// @ts-expect-error the modules are reached through the entry points, not one by one
import type * as Deep from "@ethect/core/rpc/namespaces/Eth";
import { expectType, type Same } from "./assert.js";

export type { Deep };

expectType<
  Same<
    keyof typeof Core,
    | "Address"
    | "Hash"
    | "Hex"
    | "Quantity"
    | "Eip1193"
    | "Transport"
    | "CodecError"
    | "RpcError"
    | "TransportError"
  >
>();

type Namespaces = "Eth" | "Net" | "Web3" | "Txpool" | "Debug" | "Wallet" | "Anvil" | "Evm";
expectType<Same<Extract<keyof typeof Rpc, Namespaces>, Namespaces>>();
expectType<Same<Extract<keyof typeof Rpc, "Method" | "Subscription">, "Method" | "Subscription">>();
// the values and the transports are the main entry's, and not also here
expectType<Same<Extract<keyof typeof Rpc, keyof typeof Core>, never>>();

expectType<Same<keyof typeof Testing, "AnvilNode" | "MockProvider">>();
