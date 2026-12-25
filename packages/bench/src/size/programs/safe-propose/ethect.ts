// An owner signs a transaction of a Safe, and leaves it to the others in Safe's service.
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, SignOnly, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Safe, SafeQueue } from "@ethect/core/safe";
import { KEY, SAFE, TO, URL } from "../../constants.ts";

const Treasury = Safe.proposer(Address.makeUnsafe(SAFE)).pipe(
  Layer.provide(SignOnly.privateKey(Redacted.make(KEY))),
  Layer.provideMerge(SafeQueue.hosted({ apiKey: Redacted.make("an api key") })),
  Layer.provideMerge(Transport.layer(mainnet.pipe(Transport.http(URL)))),
  Layer.provide(FetchHttpClient.layer),
);

void Tx.submit({ to: Address.makeUnsafe(TO), value: 1n })
  .pipe(Effect.provide(Treasury), Effect.runPromise)
  .then(console.log);
