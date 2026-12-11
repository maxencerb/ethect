// Send ether with a local key and wait for the receipt.
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Signer, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { KEY, TO, URL } from "../constants.ts";

const Script = Layer.merge(
  Signer.privateKey(Redacted.make(KEY)),
  Transport.layer(mainnet.pipe(Transport.http(URL))),
).pipe(Layer.provide(FetchHttpClient.layer));

void Tx.send(Call.make({ to: Address.makeUnsafe(TO), value: 1n }))
  .pipe(Effect.provide(Script), Effect.runPromise)
  .then((receipt) => console.log(receipt.blockNumber));
