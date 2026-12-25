import { layer, type Vitest } from "@effect/vitest";
import { Effect, Layer, Logger } from "effect";
import type { Call, Transport } from "../../src/index.ts";
import type { AnvilNode } from "../../src/testing.ts";
import { hurried } from "./hurry.ts";
import * as Transports from "./transports.ts";

type Suite<R> = (it: Vitest.MethodsNonLive<R | AnvilNode.AnvilNode>) => void;

/**
 * What a test logs, until it is over. A send that was cut goes on for ten seconds, to know what became
 * of it, and test files share a process: its last word would be printed in the test of another file,
 * and be taken for a line of the program that one runs.
 */
const UntilItIsOver = Logger.layer([
  Effect.map(
    Effect.acquireRelease(
      Effect.sync(() => ({ isOver: false })),
      (test) => Effect.sync(() => void (test.isOver = true)),
    ),
    (test) =>
      Logger.make<unknown, void>((said) => {
        if (!test.isOver) Logger.defaultLogger.log(said);
      }),
  ),
  Logger.tracerLogger,
]);

// Every test builds its layer anew, so it has an anvil and a connection of its
// own: nothing a test does to the chain can reach another test. The clock is
// the real one, since a node is a real process.
const suites = <R>(
  name: string,
  transports: Record<string, Layer.Layer<R, unknown, AnvilNode.AnvilNode>>,
  suite: Suite<R>,
  options?: AnvilNode.Options,
) => {
  for (const [transport, transportLayer] of Object.entries(transports)) {
    layer(
      Layer.provideMerge(transportLayer, Transports.node(options)).pipe(Layer.merge(UntilItIsOver)),
      {
        buildPerTest: true,
        excludeTestServices: true,
        concurrent: true,
      },
    )(`${name} (${transport})`, suite);
  }
};

/** Runs a suite against a fresh anvil per test, over HTTP. `options` are those of the anvil. */
export const anvil = (
  name: string,
  suite: Suite<Transport.Transport | Call.Reader>,
  options?: AnvilNode.Options,
) => suites(name, { http: Transports.all.http }, suite, options);

/** {@link anvil}, on the clock of `hurry.ts`: for tests that wait for a next look or a next block. */
export const hurriedAnvil = (
  name: string,
  suite: Suite<Transport.Transport | Call.Reader>,
  options?: AnvilNode.Options,
) => suites(name, { http: Layer.provideMerge(hurried, Transports.all.http) }, suite, options);

/**
 * Runs a suite against one anvil for all its tests, over HTTP: for tests that change nothing on
 * the chain. A generated test needs it, since each of its runs would start an anvil of its own.
 */
export const oneAnvil = (name: string, suite: Suite<Transport.Transport | Call.Reader>) =>
  layer(Layer.provideMerge(Transports.all.http, Transports.Node), { excludeTestServices: true })(
    name,
    suite,
  );

/** Runs a suite once per transport: HTTP, WebSocket, IPC and EIP-1193. */
export const everyTransport = (name: string, suite: Suite<Transport.Transport | Call.Reader>) =>
  suites(name, Transports.all, suite);

/** Runs a suite once per transport that can push: WebSocket, IPC and EIP-1193. */
export const everyPushTransport = (
  name: string,
  suite: Suite<Transport.Transport | Transport.Subscriptions | Call.Reader>,
) => suites(name, Transports.push, suite);

/** Runs a suite over WebSocket alone: for what a node pushes, whichever transport carries it. */
export const overWebSocket = (
  name: string,
  suite: Suite<Transport.Transport | Transport.Subscriptions | Call.Reader>,
) => suites(name, { webSocket: Transports.push.webSocket }, suite);
