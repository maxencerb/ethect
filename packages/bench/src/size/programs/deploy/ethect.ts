import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Deploy, Signer, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { BYTECODE, KEY, URL } from "../../constants.ts";

const deploySavings = Deploy.parse(["constructor(string name, uint256 cap)"], BYTECODE);

const Script = Layer.merge(
  Signer.privateKey(Redacted.make(KEY)),
  Transport.layer(mainnet.pipe(Transport.http(URL))),
).pipe(Layer.provide(FetchHttpClient.layer));

void Tx.send(deploySavings("Savings", 1_000n))
  .pipe(Effect.flatMap(Deploy.deployed), Effect.provide(Script), Effect.runPromise)
  .then(console.log);
