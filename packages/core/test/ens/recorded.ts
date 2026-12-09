import { readdirSync, readFileSync } from "node:fs";
import { Effect, Layer } from "effect";
import { Call, Transport } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import * as FakeHttp from "./fakeHttp.ts";
import type { Answer, Lookup } from "./lookups.ts";
import { alone } from "../harness/transports.ts";

/** Where the recordings are: one file per lookup. */
export const folder = new URL("../fixtures/ens/lookups/", import.meta.url);

/** A JSON-RPC call to the node, and what it answered. */
export interface Call {
  readonly request: { readonly method: string; readonly params: ReadonlyArray<unknown> };
  readonly response: { readonly result?: unknown; readonly error?: unknown };
}

/** A request to a gateway or for metadata, and what the server answered. */
export interface Fetch {
  readonly request: { readonly method: string; readonly url: string; readonly body?: unknown };
  readonly response: { readonly status: number; readonly type: string; readonly body: string };
}

/** A lookup made on mainnet: what was asked of whom, and how it ended. */
export interface Recording {
  readonly file: string;
  readonly lookup: Lookup;
  readonly answer: Answer;
  readonly calls: ReadonlyArray<Call>;
  readonly fetches: ReadonlyArray<Fetch>;
}

/**
 * A recording as a file: the lookup and its answer on a `==` line, then each
 * request on a `>>` line with its response on the `<<` line after it, as the
 * other recorded exchanges of these tests are written.
 */
export const write = ({ lookup, answer, calls, fetches }: Omit<Recording, "file">): string =>
  [
    `== ${JSON.stringify({ ...lookup, answer })}`,
    ...[...calls, ...fetches].flatMap(({ request, response }) => [
      `>> ${JSON.stringify(request)}`,
      `<< ${JSON.stringify(response)}`,
    ]),
    "",
  ].join("\n");

const read = (file: string): Recording => {
  const lines = readFileSync(new URL(file, folder), "utf8").split("\n");
  const json = (mark: string) =>
    lines.filter((line) => line.startsWith(mark)).map((line) => JSON.parse(line.slice(3)));
  const [{ answer, ...lookup }] = json("== ");
  const responses = json("<< ");
  const exchanges = json(">> ").map((request, index) => ({ request, response: responses[index] }));
  return {
    file: file.replace(/\.io$/, ""),
    lookup,
    answer,
    calls: exchanges.filter(({ request }) => "params" in request),
    fetches: exchanges.filter(({ request }) => "url" in request),
  };
};

/** Every recording. */
export const all = (): ReadonlyArray<Recording> =>
  readdirSync(folder)
    .filter((file) => file.endsWith(".io"))
    .toSorted()
    .map(read);

/** A request as text, to find the one recorded: an object's keys in order, a hex in lowercase. */
export const keyOf = (request: unknown): string =>
  JSON.stringify(request, (_, value: unknown) =>
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => a.localeCompare(b)))
      : typeof value === "string" && value.startsWith("0x")
        ? value.toLowerCase()
        : value,
  );

/** The recorded exchanges by their request, and which of them were asked for. */
export const table = <E extends Call | Fetch>(exchanges: ReadonlyArray<E>) => {
  const byRequest = new Map(exchanges.map((exchange) => [keyOf(exchange.request), exchange]));
  const asked = new Set<string>();
  return {
    /** The response recorded for a request. None fails the test: nothing else may be asked. */
    answer: (request: E["request"]): E["response"] => {
      const key = keyOf(request);
      const found = byRequest.get(key);
      if (found === undefined) throw new Error(`This was not asked when recording: ${key}`);
      asked.add(key);
      return found.response;
    },
    /** The requests recorded that were not asked for. */
    unasked: () => [...byRequest.keys()].filter((key) => !asked.has(key)),
  };
};

/**
 * One `eth_call` per read, as they were recorded and as viem sends them: what the
 * reader merges is no longer the request of one lookup. Under a test clock it is
 * also what a read needs: the window of a batch never closes there.
 */
export const unbatched = Call.batching(false);

/**
 * The names, answered from a recording: the node and the servers are both
 * scripted, and a request that was not recorded fails the test.
 */
export const replay = ({ calls, fetches }: Recording) => {
  const node = table(calls);
  const servers = table(fetches);
  const rpc = MockHttp.make((body) =>
    Effect.sync(() => {
      const { result, error } = node.answer({ method: body.method, params: body.params });
      return MockHttp.json({ jsonrpc: "2.0", id: body.id, ...(error ? { error } : { result }) });
    }),
  );
  const http = FakeHttp.make(({ method, url, body }) => {
    const {
      status,
      type,
      body: text,
    } = servers.answer(body === undefined ? { method, url } : { method, url, body });
    return new Response(text, { status, headers: { "content-type": type } });
  });
  return {
    layer: Ens.layer().pipe(
      Layer.provide(alone(Transport.http("https://node.test")).pipe(Layer.provide(rpc.layer))),
      Layer.provide(http.layer),
      Layer.provide(unbatched),
    ),
    /** What was recorded and not asked for: nothing, when the same requests were made. */
    unasked: () => [...node.unasked(), ...servers.unasked()],
  };
};
