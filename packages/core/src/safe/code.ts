/** Whether a contract is on the chain of a transport. One that is there is asked for once. */
import { Effect } from "effect";
import { ask } from "../internal/ask.ts";
import { moving } from "../internal/chain.ts";
import type * as Address from "../primitives/Address.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import { type Error, Transport } from "../transport/service.ts";

/** The contracts found through each transport. One that is missing may be published later. */
const found = new WeakMap<Transport["Service"], Set<Address.Address>>();

export const isThere = (address: Address.Address): Effect.Effect<boolean, Error, Transport> =>
  Transport.use((transport) => {
    const known = found.get(transport) ?? new Set<Address.Address>();
    if (known.has(address)) return Effect.succeed(true);
    return Effect.map(ask(getCode(address, "latest")), (code) => {
      const is = code !== "0x";
      // the user of a wallet moves it to another chain, where the contract may be missing
      if (is && !moving(transport)) found.set(transport, known.add(address));
      return is;
    });
  });
