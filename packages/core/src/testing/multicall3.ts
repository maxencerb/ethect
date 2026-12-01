/**
 * Multicall3 on anvil. A fresh anvil has no contract at all, so reads that are merged go out
 * as an `eth_call` with the code of Multicall3 placed by a state override. With its code where
 * every chain has it, they go out as on a real chain: one plain `eth_call`.
 *
 * ```text
 * anvil_setCode(0xcA11bde05977b3631167028862bE2a173976CA11, the runtime code of Multicall3)
 * ```
 */
import { Effect } from "effect";
import { address } from "../call/batching/multicall3.ts";
import { ask } from "../internal/ask.ts";
import { runtime } from "../internal/bytecode/Multicall3.ts";
import type * as Address from "../primitives/Address.ts";
import { setCode } from "../rpc/namespaces/anvil/state.ts";
import type { Error, Transport } from "../transport/service.ts";

/** Puts the code of Multicall3 at its usual address, or at the one given. */
export const placeMulticall3 = (
  at: Address.Address = address,
): Effect.Effect<void, Error, Transport> => Effect.asVoid(ask(setCode(at, runtime)));
