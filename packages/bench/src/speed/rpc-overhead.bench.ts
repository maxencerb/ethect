/**
 * Where ethect's per-call cost goes: one `eth_getBalance` built up piece by
 * piece, the transports around it, the HTTP request path, and the cold cost of
 * building a layer. Run with `vpx src/speed/rpc-overhead.bench.ts [group…]`.
 *
 * Contenders named `(proposed …)` rebuild one piece of the built package here
 * with a fix (packages/core/src is not edited), and must give the same result.
 */
import { Effect, identity, Layer, ManagedRuntime, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import {
  Address,
  Call,
  Hex,
  RpcError,
  Signature,
  Transport,
  TransportError,
  Tx,
} from "@ethect/core";
import { mainnet as ethectMainnet } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";
import { createPublicClient, custom, keccak256 } from "viem";
import { sign as viemSign } from "viem/accounts";
import { mainnet as viemMainnet } from "viem/chains";
import { compare, type CompareOptions, type Contenders } from "../harness.ts";
import { ethectLayers, KEY, runtimeOf, signerLayer, viemClient } from "./rpc/clients.ts";
import * as Node from "./rpc/node.ts";

const FILE = "rpc-overhead";
const only = process.argv.slice(2);
const wanted = (group: string) => only.length === 0 || only.some((word) => group.includes(word));
const run = async (group: string, contenders: () => Contenders, options: CompareOptions = {}) => {
  if (wanted(group)) await compare(FILE, group, contenders(), options);
};

const ACCOUNT = Address.makeUnsafe("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");
const text = (value: unknown) => String(value);

const raw = await runtimeOf(ethectLayers.raw);

// --- one eth_getBalance, piece by piece, over the bare synchronous service -------------------

const encode = Schema.encodeEffect(Eth.getBalance.params as Schema.Codec<any, any>);
const decode = Schema.decodeUnknownEffect(Eth.getBalance.result as Schema.Codec<any, any>);
const requested = Transport.Transport.use((transport) =>
  transport.request("eth_getBalance", [ACCOUNT, "latest"]),
);
const encoded = Transport.Transport.use((transport) =>
  Effect.flatMap(encode([ACCOUNT, "latest"]), (params) =>
    transport.request("eth_getBalance", params),
  ),
);
const decoded = (args: ReadonlyArray<unknown>) =>
  Transport.Transport.use((transport) =>
    encode(args).pipe(
      Effect.flatMap((params) => transport.request("eth_getBalance", params)),
      Effect.flatMap(decode),
    ),
  );
/** What `Method` does today: the span made per call, with a stack trace captured each time. */
const spanned = (...args: ReadonlyArray<unknown>) =>
  decoded(args).pipe(Effect.withSpan("eth_getBalance", { kind: "client" }));
/** The proposal: the span's options made once per method, no stack trace (it would point into Method.ts). */
const span = Effect.withSpan("eth_getBalance", { kind: "client" }, { captureStackTrace: false });
const spannedOnce = (...args: ReadonlyArray<unknown>) => span(decoded(args));

await run(
  "breakdown: one eth_getBalance, piece by piece (bare sync service, ManagedRuntime)",
  () => ({
    "runPromise(Effect.void)": () => raw.runPromise(Effect.void),
    "+ transport.request": () => raw.runPromise(requested),
    "+ encode params": () => raw.runPromise(encoded),
    "+ decode result": () => raw.runPromise(decoded([ACCOUNT, "latest"])),
    "+ withSpan (as today)": () => raw.runPromise(spanned(ACCOUNT, "latest")),
    "+ withSpan (proposed)": () => raw.runPromise(spannedOnce(ACCOUNT, "latest")),
    "Eth.getBalance (built)": () => raw.runPromise(Eth.getBalance(ACCOUNT, "latest")),
  }),
);

await run("breakdown: the same, run with Effect.runSync (no promise, no runtime)", () => {
  const service = {
    request: (method: string, params: unknown) =>
      Effect.sync(() => Node.answer(method, params as never)),
  };
  const provide = Effect.provideService(Transport.Transport, service as never);
  return {
    "runSync(Effect.void)": () => Effect.runSync(Effect.void),
    "Eth.getBalance": () => Effect.runSync(provide(Eth.getBalance(ACCOUNT, "latest"))),
    "Eth.getBalance (proposed span)": () => Effect.runSync(provide(spannedOnce(ACCOUNT, "latest"))),
  };
});

await run("breakdown: Effect.withSpan alone (runSync of Effect.void)", () => {
  const once = Effect.withSpan("x", { kind: "client" }, { captureStackTrace: false });
  return {
    "no span": () => Effect.runSync(Effect.void),
    "withSpan per call (as Method)": () =>
      Effect.runSync(Effect.void.pipe(Effect.withSpan("x", { kind: "client" }))),
    "withSpan per call, no stack": () =>
      Effect.runSync(
        Effect.void.pipe(Effect.withSpan("x", { kind: "client" }, { captureStackTrace: false })),
      ),
    "withSpan made once, no stack": () => Effect.runSync(once(Effect.void)),
  };
});

// --- params ----------------------------------------------------------------------------------

const callParams = Schema.encodeEffect(Eth.call.params as Schema.Codec<any, any>);
const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const DATA = `0x70a08231000000000000000000000000${ACCOUNT.slice(2)}`;
await run("params: encoding the params of a call", () => ({
  "eth_getBalance [address, tag]": () => Effect.runSync(encode([ACCOUNT, "latest"])),
  "eth_call [{ to, data }, tag]": () =>
    Effect.runSync(callParams([{ to: USDC, data: DATA }, "latest"])),
  "plain JS (what viem sends)": () => [{ to: USDC, data: DATA }, "latest"],
}));

// --- transports ------------------------------------------------------------------------------

/** The EIP-1193 transport rebuilt without the Debug log of each request. */
const isRpcError = Schema.is(RpcError.Wire);
const eip1193Quiet = Layer.succeed(Transport.Transport, {
  request: (method, params) =>
    Effect.tryPromise({
      try: () => Node.provider.request({ method, params }),
      catch: identity,
    }).pipe(
      Effect.mapError((error) =>
        isRpcError(error)
          ? RpcError.fromWire(error)
          : new TransportError.TransportError({
              reason: { _tag: "MalformedResponse", body: error },
              message: "The answer is not valid JSON-RPC",
              cause: error,
            }),
      ),
    ),
});

const runtimes = {
  raw,
  promise: await runtimeOf(ethectLayers.promise),
  eip1193: await runtimeOf(ethectLayers.eip1193),
  eip1193Quiet: await runtimeOf(
    Transport.layer(ethectMainnet.pipe(Transport.fromLayer(eip1193Quiet))),
  ),
  wrapped: await runtimeOf(ethectLayers.eip1193Wrapped),
  measured: await runtimeOf(ethectLayers.eip1193Measured),
  fallback: await runtimeOf(ethectLayers.eip1193Fallback),
  http: await runtimeOf(ethectLayers.http),
};
const viemCustom = viemClient("custom");
const viemHttp = viemClient("http");

await run(
  "transport: one eth_getBalance through each transport",
  () => ({
    "ethect (bare sync service)": () => runtimes.raw.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "ethect (own promise layer)": () =>
      runtimes.promise.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "ethect (eip1193)": () => runtimes.eip1193.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "ethect (eip1193, proposed: no log)": () =>
      runtimes.eip1193Quiet.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "ethect (eip1193 + wrap)": () => runtimes.wrapped.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "ethect (eip1193 + measured)": () =>
      runtimes.measured.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "ethect (fallback of one)": () =>
      runtimes.fallback.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "viem (custom)": () => viemCustom.getBalance({ address: ACCOUNT }),
  }),
  { same: text },
);

// --- eth_call: the params of a call the library built itself --------------------------------

const decodeHex = Schema.decodeUnknownEffect(Hex.schema);
const ethCallSpan = Effect.withSpan("eth_call", { kind: "client" }, { captureStackTrace: false });
/**
 * The proposal for reads the library builds (`Call.direct`): `to` is an `Address` and `data`
 * hex it encoded, so the request is written as the wire wants it (EIP-55 `to`) without the
 * 20-field `TransactionRequest` schema; the answer is still decoded by its schema.
 */
const trustedCall = (to: Address.Address, data: string) =>
  ethCallSpan(
    Transport.Transport.use((transport) =>
      Effect.flatMap(
        transport.request("eth_call", [{ to: Address.checksum(to), data }, "latest"]),
        decodeHex,
      ),
    ),
  );
await run(
  "eth_call: one call over the provider, params as the library builds them",
  () => ({
    "ethect (Eth.call)": () =>
      runtimes.eip1193.runPromise(Eth.call({ to: USDC, data: DATA as Hex.Hex }, "latest")),
    "ethect (proposed: trusted params)": () => runtimes.eip1193.runPromise(trustedCall(USDC, DATA)),
    "viem (call)": () => viemCustom.call({ to: USDC, data: DATA as Hex.Hex }),
  }),
  { same: (result: any) => String(result?.data ?? result) },
);

// --- send: what a local signature costs --------------------------------------------------------

const signing = await runtimeOf(Layer.merge(ethectLayers.eip1193, signerLayer));
const RECIPIENT = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
const digest = keccak256("0x1234");
const keyBytes = Hex.toBytesResult(KEY);
const digestBytes = Hex.toBytesResult(digest);
const signature = Signature.toHex(
  (() => {
    const signed = secp256k1.sign((digestBytes as any).success, (keyBytes as any).success, {
      prehash: false,
      lowS: true,
      format: "recovered",
    });
    const { r, s, recovery } = secp256k1.Signature.fromBytes(signed, "recovered");
    return { r, s, yParity: recovery === 1 ? 1 : 0 } as const;
  })(),
);
await run(
  "send: a local transaction, and the signature work inside it",
  () => ({
    "ethect (Tx.submit, whole)": () =>
      signing.runPromise(Tx.submit(Call.make({ to: RECIPIENT, value: 1n }))),
    "noble 2.4 sign (as ethect signs)": () =>
      secp256k1.sign((digestBytes as any).success, (keyBytes as any).success, {
        prehash: false,
        lowS: true,
        format: "recovered",
      }),
    "ethect recovery check (Signature.recoverResult)": () =>
      Signature.recoverResult(digest, signature),
    "viem sign (noble 1.9)": () => viemSign({ hash: digest, privateKey: KEY }),
  }),
  { time: 400 },
);
await signing.dispose();

// --- HTTP ------------------------------------------------------------------------------------

/**
 * The single-call path of `Transport.http`, rebuilt with `fixes`:
 *
 * - `lazyError`: the `TransportError` for an answer that is no JSON-RPC is made when one is
 *   needed, not for every response (http.ts builds `unanswered` before it parses);
 * - `plainJson`: `JSON.parse` and a plain read of the envelope, in place of
 *   `Schema.fromJsonString(Schema.Unknown)` and the `Schema.Union` of three envelopes;
 * - `noClientSpan`: the HTTP client's own span and trace headers off
 *   (`HttpClient.TracerDisabledWhen`), the method's span still there.
 */
const httpRebuilt = (fixes: { lazyError: boolean; plainJson: boolean; noClientSpan: boolean }) =>
  Layer.effect(Transport.Transport)(
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const execute = fixes.noClientSpan
        ? (request: HttpClientRequest.HttpClientRequest) =>
            client
              .execute(request)
              .pipe(Effect.provideService(HttpClient.TracerDisabledWhen, () => true))
        : client.execute;
      let nextId = 0;
      const malformed = (body: unknown) =>
        new TransportError.TransportError({
          reason: { _tag: "MalformedResponse", body },
          message: "The answer is not valid JSON-RPC",
        });
      const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
      const parse = (text: string) =>
        fixes.plainJson
          ? Effect.try({ try: () => JSON.parse(text) as unknown, catch: () => malformed(text) })
          : Effect.mapError(decodeJson(text), () => malformed(text));
      const request = (method: string, params: unknown) =>
        Effect.gen(function* () {
          const body = JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params });
          const [status, text] = yield* HttpClientRequest.post("http://node.invalid/rpc").pipe(
            HttpClientRequest.bodyText(body, "application/json"),
            execute,
            Effect.flatMap((response) =>
              Effect.all([Effect.succeed(response.status), response.text]),
            ),
            Effect.mapError(
              (cause) =>
                new TransportError.TransportError({
                  reason: { _tag: "Unreachable" },
                  message: "The HTTP request failed",
                  cause,
                }),
            ),
          );
          const unanswered = fixes.lazyError ? undefined : malformed(text);
          const json: any = yield* parse(text);
          if (status < 200 || status >= 300 || typeof json !== "object" || json === null) {
            return yield* Effect.fail(unanswered ?? malformed(text));
          }
          if ("error" in json) return yield* Effect.fail(RpcError.fromWire(json.error));
          if ("result" in json) return json.result;
          return yield* Effect.fail(unanswered ?? malformed(text));
        });
      return { request };
    }),
  );
const fetchLayer = FetchHttpClient.layer.pipe(
  Layer.provideMerge(Layer.succeed(FetchHttpClient.Fetch, Node.fetch as typeof globalThis.fetch)),
);
const httpRuntime = (fixes: Parameters<typeof httpRebuilt>[0]) =>
  runtimeOf(
    Transport.layer(ethectMainnet.pipe(Transport.fromLayer(httpRebuilt(fixes)))).pipe(
      Layer.provideMerge(fetchLayer),
    ),
  );
const httpAsToday = await httpRuntime({ lazyError: false, plainJson: false, noClientSpan: false });
const httpLazy = await httpRuntime({ lazyError: true, plainJson: false, noClientSpan: false });
const httpLazyPlain = await httpRuntime({ lazyError: true, plainJson: true, noClientSpan: false });
const httpNoSpan = await httpRuntime({ lazyError: true, plainJson: true, noClientSpan: true });

await run(
  "http: one eth_getBalance over HTTP (in-memory fetch), the request path",
  () => ({
    "ethect (http, built)": () => runtimes.http.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "ethect (rebuilt, as today)": () => httpAsToday.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "ethect (proposed: lazy error)": () => httpLazy.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "ethect (+ JSON.parse)": () => httpLazyPlain.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "ethect (+ no client span)": () => httpNoSpan.runPromise(Eth.getBalance(ACCOUNT, "latest")),
    "viem (http)": () => viemHttp.getBalance({ address: ACCOUNT }),
  }),
  { same: text },
);

await run("http: what one HTTP exchange costs below the transport", () => {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "eth_getBalance",
    params: [ACCOUNT, "latest"],
  });
  const exchange = Effect.flatMap(HttpClient.HttpClient, (client) =>
    HttpClientRequest.post("http://node.invalid/rpc").pipe(
      HttpClientRequest.bodyText(body, "application/json"),
      client.execute,
      Effect.flatMap((response) => response.text),
    ),
  );
  const quiet = exchange.pipe(Effect.provideService(HttpClient.TracerDisabledWhen, () => true));
  const fetching = ManagedRuntime.make(fetchLayer);
  return {
    "fetch + text (plain)": () => Node.fetch("x", { body }).then((response) => response.text()),
    "Effect HttpClient execute + text": () => fetching.runPromise(exchange),
    "Effect HttpClient, tracer disabled": () => fetching.runPromise(quiet),
    "TransportError construction": () =>
      new TransportError.TransportError({
        reason: { _tag: "MalformedResponse", body },
        message: "The answer is not valid JSON-RPC",
      }),
  };
});

// --- cold: a new client, then its first call --------------------------------------------------

await run(
  "cold: build the transport layer, then one eth_getBalance",
  () => ({
    "ethect (Effect.provide(Transport.layer))": () =>
      Effect.runPromise(
        Eth.getBalance(ACCOUNT, "latest").pipe(
          Effect.provide(Transport.layer(ethectMainnet.pipe(Transport.eip1193(Node.provider)))),
        ),
      ),
    "ethect (ManagedRuntime, then dispose)": async () => {
      const runtime = ManagedRuntime.make(
        Transport.layer(ethectMainnet.pipe(Transport.eip1193(Node.provider))),
      );
      const balance = await runtime.runPromise(Eth.getBalance(ACCOUNT, "latest"));
      await runtime.dispose();
      return balance;
    },
    "ethect (bare service, no chain check)": () =>
      Effect.runPromise(
        Eth.getBalance(ACCOUNT, "latest").pipe(
          Effect.provide(Transport.eip1193(Node.provider)(ethectMainnet).transport),
        ),
      ),
    "viem (createPublicClient)": () =>
      createPublicClient({ chain: viemMainnet, transport: custom(Node.provider) }).getBalance({
        address: ACCOUNT,
      }),
  }),
  { same: text },
);

await Promise.all(
  [...Object.values(runtimes), httpAsToday, httpLazy, httpLazyPlain, httpNoSpan].map((runtime) =>
    runtime.dispose(),
  ),
);
