// The get-balance program with every module imported from its own path, as esbuild needs:
// `import { Effect } from "effect"` and `import { Transport } from "@ethect/core"` each make
// esbuild keep a whole namespace object.
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Address from "@ethect/core/Address";
import * as Transport from "@ethect/core/Transport";
import { mainnet } from "@ethect/core/chains";
// `Eth` has no path of its own: `@ethect/core/rpc/Eth` does not resolve.
import { Eth } from "@ethect/core/rpc";
import { ACCOUNT, URL } from "../constants.ts";

void Eth.getBalance(Address.makeUnsafe(ACCOUNT), "latest")
  .pipe(
    Effect.provide(Transport.layer(mainnet.pipe(Transport.http(URL)))),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  )
  .then(console.log);
