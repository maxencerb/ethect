/**
 * Records the lookups of `lookups.ts` on mainnet, for `recorded.test.ts` to replay.
 *
 *   vpx packages/core/test/ens/record.ts <the HTTP URL of a mainnet node> [a file name, to record one]
 *
 * The node is sent plain JSON-RPC reads and nothing else: `eth_call`, and `eth_chainId` for an
 * avatar that is an NFT. An offchain name sends what any lookup of it sends: a request to the
 * gateway its resolver names. An NFT avatar asks for the token's metadata where it is kept.
 * What each answered is written to `test/fixtures/ens/lookups/`, one file per lookup.
 */
import { writeFileSync } from "node:fs";
import { Effect, Layer } from "effect";
import { Call as Reads, Transport } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { answerOf, lookups } from "./lookups.ts";
import { type Call, type Fetch, folder, write } from "./recorded.ts";
import * as MockFetch from "../harness/mockFetch.ts";
import { alone } from "../harness/transports.ts";

const [url, only] = process.argv.slice(2);
if (url === undefined) throw new Error("Give the HTTP URL of a mainnet node");

/** Effect's client over a `fetch` that writes down what it sends and what comes back, and passes both on. */
const recording = (
  record: (
    request: { method: string; url: string; body?: unknown },
    response: Fetch["response"],
  ) => void,
) =>
  MockFetch.over(async (input, init = {}) => {
    const response = await fetch(input, init);
    const text = await response.text();
    const type = response.headers.get("content-type") ?? "";
    record(
      {
        method: init.method ?? "GET",
        url: input as string,
        // text, or the bytes of one
        ...(init.body && { body: JSON.parse(await new Response(init.body).text()) as unknown }),
      },
      { status: response.status, type, body: text },
    );
    return new Response(text, { status: response.status, headers: { "content-type": type } });
  });

for (const [file, lookup] of Object.entries(lookups)) {
  if (only !== undefined && only !== file) continue;
  const calls: Array<Call> = [];
  const fetches: Array<Fetch> = [];
  // the node answers JSON-RPC: its exchanges are kept as the call and its answer
  const node = recording((request, response) => {
    const { method, params } = request.body as Call["request"];
    const { result, error } = JSON.parse(response.body) as Call["response"];
    calls.push({ request: { method, params }, response: error ? { error } : { result } });
  });
  const servers = recording((request, response) => fetches.push({ request, response }));
  const names = Ens.layer().pipe(
    Layer.provide(alone(Transport.http(url)).pipe(Layer.provide(node))),
    Layer.provide(servers),
    // the reader that batches, as a transport's layer gives it
    Layer.provide(Reads.batching()),
  );
  const answer = await Effect.runPromise(Effect.provide(answerOf(lookup), names));
  writeFileSync(new URL(`${file}.io`, folder), write({ lookup, answer, calls, fetches }));
  console.log(
    file.padEnd(28),
    JSON.stringify(answer).slice(0, 90),
    `(${calls.length} calls, ${fetches.length} requests)`,
  );
  // a public node is asked slowly
  await new Promise((resolve) => setTimeout(resolve, 300));
}
