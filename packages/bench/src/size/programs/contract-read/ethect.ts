import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Abi, Address, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { POOL, URL } from "../../constants.ts";

const Pool = Abi.parse([
  "function observe(uint32[] secondsAgos) view returns (int56[] ticks, uint160[] liquidity)",
]);

void Pool(Address.makeUnsafe(POOL))
  .observe([3600, 0])
  .pipe(
    Effect.provide(Transport.layer(mainnet.pipe(Transport.http(URL)))),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  )
  .then(({ ticks }) => console.log(ticks));
