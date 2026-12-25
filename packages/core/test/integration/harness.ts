/**
 * What the integration tests share: where the node is, a transport that
 * counts what it is asked, and a way to call that tells a method the node
 * does not serve from one that fails.
 */
import { Context, Data, Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "../../src/index.ts";
import { type Block, Eth, type Method, Web3 } from "../../src/rpc.ts";
import * as Fixtures from "../harness/fixtures.ts";
import { alone } from "../harness/transports.ts";

/** The node's HTTP URL. Without it the suite is skipped. */
export const httpUrl = process.env["ETHECT_RPC_URL"] || undefined;
/** Its WebSocket URL, for the subscription. Without it that test is skipped. */
export const wsUrl = process.env["ETHECT_WS_URL"] || undefined;
/** The pause before each call, in milliseconds: 100 by default, more for an endpoint that limits its rate. */
const pause = Number(process.env["ETHECT_RPC_PAUSE"] ?? 100);

/** What a run found out about the node, printed when it ends. */
export const report = {
  node: "an unknown client",
  calls: [] as Array<string>,
  /** The methods the node does not serve, each with what it answered. */
  unserved: new Map<string, string>(),
  /** What the node sent that no definition read, by method and path. */
  notRead: new Set<string>(),
  /** What was not checked, and why. */
  notes: new Set<string>(),
};

/** A method this node does not serve: not a failure, a line in the report. */
export class Unserved extends Data.TaggedError("Unserved")<{
  readonly method: string;
  readonly answer: string;
}> {}

// A node says so with a code of JSON-RPC or EIP-1193. An endpoint in front of
// one refuses with a code of its own and a sentence: a plan, a token, a limit.
const unservedReasons = new Set([
  "MethodNotFound",
  "MethodNotSupported",
  "UnsupportedMethod",
  "LimitExceeded",
  "RateLimited",
]);
const unservedMessage =
  /not (available|supported|allowed|whitelisted|enabled|implemented)|unsupported|is disabled|only core evm|paid plan|token|api key|archive|limit|filter settings/i;

let lastAnswer: unknown;

/** Counts the calls made, and keeps the last answer as the node sent it. */
export const counted = <E, R>(transport: Layer.Layer<Transport.Transport, E, R>) =>
  Layer.effect(Transport.Transport)(
    Effect.gen(function* () {
      const inner = yield* Transport.Transport;
      const request: Transport.Transport["Service"]["request"] = (method, params) => {
        report.calls.push(method);
        return Effect.sleep(pause).pipe(
          Effect.andThen(inner.request(method, params)),
          Effect.tap((answer) => Effect.sync(() => (lastAnswer = answer))),
        );
      };
      return { request };
    }),
  ).pipe(Layer.provide(transport));

/** What a call in these tests can fail with. */
export type Failure = Method.Error | Unserved | Schema.SchemaError;

/**
 * Calls a method as a program would. An answer that does not decode fails the
 * test; what the node sent that the definition did not read goes to the
 * report, and so does a method the node does not serve, as {@link Unserved}.
 */
export const read =
  <M extends Method.Any>(method: M) =>
  (...args: Parameters<M>): Effect.Effect<M["result"]["Type"], Failure, Transport.Transport> =>
    Effect.gen(function* () {
      const call: Effect.Effect<unknown, Method.Error, Transport.Transport> = method(...args);
      const result = yield* Effect.catchTag(
        call,
        "RpcError",
        (error): Effect.Effect<never, Failure> =>
          unservedReasons.has(error.reason._tag) || unservedMessage.test(error.message)
            ? Effect.fail(new Unserved({ method: method.method, answer: error.message }))
            : Effect.fail(error),
      );
      const written = yield* Schema.encodeEffect(method.result as Schema.Codec<unknown>)(result);
      for (const path of Fixtures.lost(lastAnswer, written)) {
        report.notRead.add(`${method.method} ${path.replaceAll(/\.\d+(?=\.|$)/g, "[]")}`);
      }
      return result;
    });

/** Puts a method the node does not serve in the report. */
export const noteUnserved = (unserved: Unserved) =>
  Effect.sync(() => {
    report.unserved.set(unserved.method, unserved.answer);
    return undefined;
  });

/** The result of a call, or `undefined` where the node does not serve its method. */
export const ifServed = <A, R>(
  call: Effect.Effect<A, Failure, R>,
): Effect.Effect<A | undefined, Exclude<Failure, Unserved>, R> =>
  Effect.catchTag(call, "Unserved", noteUnserved);

const [, inFull] = Eth.getBlockByNumber.variants;

/**
 * The node under test, and the block every test reads: 16 behind the head, so
 * that every backend of a balanced endpoint has it, and a full node, which
 * keeps the state of the last hundred blocks or so, still has its state.
 */
export class Node extends Context.Service<
  Node,
  {
    readonly chainId: number;
    readonly block: Block.Full;
    /** A transaction of the block: the first of a type this library names, if it has one. */
    readonly transaction: Block.Full["transactions"][number] | undefined;
  }
>()("@ethect/core/test/integration/Node") {
  static readonly layer = Layer.effect(Node)(
    Effect.gen(function* () {
      report.node = (yield* ifServed(read(Web3.clientVersion)())) ?? report.node;
      const chainId = yield* read(Eth.chainId)();
      const head = yield* read(Eth.blockNumber)();
      const block = yield* read(inFull)(head - 16n, true);
      if (block === null) return yield* Effect.die(`the node has no block ${head - 16n}`);
      // a chain's own types come first in its blocks, and are sent by no account
      const ofKnownType = block.transactions.find(({ type }) => !type.startsWith("0x"));
      return { chainId, block, transaction: ofKnownType ?? block.transactions[0] };
    }),
  );
}

/** The transport to the node under test, over HTTP. */
export const Http = (url: string) =>
  counted(alone(Transport.http(url)).pipe(Layer.provide(FetchHttpClient.layer)));

/** The lines of the report, for the end of a run. */
export const summary = (): string =>
  [
    `${report.node}: ${report.calls.length} calls`,
    ...[...report.unserved].map(([method, answer]) => `  not served: ${method} (${answer})`),
    ...[...report.notRead].sort().map((field) => `  not read: ${field}`),
    ...[...report.notes].map((note) => `  note: ${note}`),
  ].join("\n");
