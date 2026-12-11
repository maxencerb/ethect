// The send-tx program with every module imported from its own path (see get-balance).
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Address from "@ethect/core/Address";
import * as Call from "@ethect/core/Call";
import * as Signer from "@ethect/core/Signer";
import * as Transport from "@ethect/core/Transport";
import * as Tx from "@ethect/core/Tx";
import { mainnet } from "@ethect/core/chains";
import { KEY, TO, URL } from "../constants.ts";

const Script = Layer.merge(
  Signer.privateKey(Redacted.make(KEY)),
  Transport.layer(mainnet.pipe(Transport.http(URL))),
).pipe(Layer.provide(FetchHttpClient.layer));

void Tx.send(Call.make({ to: Address.makeUnsafe(TO), value: 1n }))
  .pipe(Effect.provide(Script), Effect.runPromise)
  .then((receipt) => console.log(receipt.blockNumber));
