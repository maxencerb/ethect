// The ERC-20 Transfer events of USDC over the last hundred blocks, decoded.
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Erc20, Ev, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { URL, USDC } from "../constants.ts";

const program = Effect.gen(function* () {
  const head = yield* Call.read(Call.blockNumber);
  return yield* Ev.logs(Erc20.Transfer, {
    address: Address.makeUnsafe(USDC),
    fromBlock: head - 100n,
  });
});

void program
  .pipe(
    Effect.provide(Transport.layer(mainnet.pipe(Transport.http(URL)))),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  )
  .then((events) => console.log(events.map((event) => [event.from, event.to, event.value])));
