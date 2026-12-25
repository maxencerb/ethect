import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Logger, Redacted, References, Schedule, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Socket } from "effect/socket";
import { Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { assertSealed, marker, recorded } from "../harness/leaks.ts";
import * as MockSocket from "../harness/mockSocket.ts";
import { until } from "../harness/pushers.ts";
import { alone } from "../harness/transports.ts";

// What the log says of a socket that is away: a subscription waits for it, and no failure tells.

/** Runs a program, and gives each line that it logs as it comes, with its level. */
const logging = <A, E, R>(
  program: (lines: ReadonlyArray<string>) => Effect.Effect<A, E, R>,
  level: "Info" | "Debug" = "Info",
) => {
  const lines: Array<string> = [];
  const logger = Logger.make(
    ({ logLevel, message }) => void lines.push(`${logLevel}: ${String(message)}`),
  );
  return program(lines).pipe(
    Effect.provide(Logger.layer([logger])),
    Effect.provideService(References.MinimumLogLevel, level),
    Effect.as(lines),
  );
};

/** What `during` logs, over a socket that somebody subscribed on. */
const over = (
  socket: MockSocket.MockSocket,
  during: (lines: ReadonlyArray<string>) => Effect.Effect<unknown>,
  options?: Transport.SocketOptions & { readonly level?: "Debug" },
) =>
  logging(
    (lines) =>
      Effect.gen(function* () {
        yield* Eth.subscribe.newHeads().pipe(Stream.runDrain, Effect.ignore, Effect.forkScoped);
        yield* Effect.yieldNow;
        yield* during(lines);
      }).pipe(
        Effect.scoped,
        Effect.provide(alone(Transport.ipc(options)).pipe(Layer.provide(socket.layer))),
      ),
    options?.level,
  );

const node = () => MockSocket.make(({ id }) => ({ jsonrpc: "2.0", id, result: "0x1" }));

const away =
  "Warn: The node cannot be reached: ECONNREFUSED. It is tried again, and subscriptions wait";

describe("the log of a socket", () => {
  it.effect("says once that nobody listens, however often it is tried", () =>
    Effect.gen(function* () {
      const socket = node();
      let tries = 0;
      Object.defineProperty(socket, "reachable", { get: () => (tries++, false) });
      const lines = yield* over(socket, (lines) =>
        Effect.gen(function* () {
          yield* until(() => tries === 1);
          // at once: whoever starts a program with a wrong URL is there to read it
          yield* TestClock.adjust(0);
          assert.deepStrictEqual(lines, [away]);
          yield* TestClock.adjust("10 minutes");
        }),
      );
      assert.isAbove(tries, 100);
      assert.deepStrictEqual(lines, [away]);
    }),
  );

  it.effect("says when a node that comes later is there, and has lasted", () =>
    Effect.gen(function* () {
      const socket = node();
      socket.reachable = false;
      const lines = yield* over(
        socket,
        (lines) =>
          Effect.gen(function* () {
            yield* TestClock.adjust("61 seconds");
            socket.reachable = true;
            yield* TestClock.adjust("1 second");
            assert.strictEqual(socket.connections(), 1);
            yield* TestClock.adjust("4 seconds");
            assert.lengthOf(lines, 1);
            yield* TestClock.adjust("1 minute");
          }),
        { reconnect: Schedule.spaced("1 second") },
      );
      assert.deepStrictEqual(lines, [away, "Info: The node is connected, after 1m 2s"]);
    }),
  );

  it.effect("says each time that a node goes away and comes back", () =>
    Effect.gen(function* () {
      const socket = node();
      const lines = yield* over(socket, () =>
        Effect.gen(function* () {
          for (let time = 0; time < 2; time++) {
            yield* TestClock.adjust("1 minute");
            socket.reachable = false;
            socket.drop();
            yield* TestClock.adjust("10 seconds");
            socket.reachable = true;
            yield* TestClock.adjust("1 minute");
          }
        }),
      );
      const back = lines[1]!;
      assert.match(back, /^Info: The node is connected, after 1\ds$/);
      assert.deepStrictEqual(lines, [away, back, away, back]);
    }),
  );

  it.effect("says nothing of a connection that is replaced at once, but for a debug line", () =>
    Effect.gen(function* () {
      const program = (socket: MockSocket.MockSocket) => () =>
        Effect.gen(function* () {
          yield* TestClock.adjust("1 hour");
          socket.drop();
          yield* until(() => socket.connections() === 2);
          yield* TestClock.adjust("1 hour");
        });
      const quiet = node();
      assert.deepStrictEqual(yield* over(quiet, program(quiet)), []);
      const told = node();
      const lines = yield* over(told, program(told), { level: "Debug" });
      assert.deepStrictEqual(
        lines.filter((line) => line.includes("The node")),
        [
          "Debug: The node: another connection is made at once. The socket closed before the node answered",
        ],
      );
    }),
  );

  it.effect("takes a node that drops every connection for one that is away", () =>
    Effect.gen(function* () {
      const socket = node();
      socket.closesOnOpen = true;
      const lines = yield* over(socket, () => TestClock.adjust("10 minutes"));
      assert.isAbove(socket.connections(), 100);
      assert.deepStrictEqual(lines, [
        "Warn: The node cannot be reached: the last connection closed soon after it opened. It is tried again, and subscriptions wait",
      ]);
    }),
  );

  it.effect("says that it gives up, when the schedule ends", () =>
    Effect.gen(function* () {
      const socket = node();
      socket.reachable = false;
      const lines = yield* over(socket, () => TestClock.adjust("1 minute"), {
        reconnect: Schedule.recurs(3),
      });
      assert.deepStrictEqual(lines, [
        away,
        "Warn: The node cannot be reached: ECONNREFUSED. It is not tried again: its reconnect schedule has ended",
      ]);
    }),
  );

  it.effect("says nothing of a layer that closes, connected or not yet", () =>
    Effect.gen(function* () {
      const socket = node();
      assert.deepStrictEqual(
        yield* over(socket, () => TestClock.adjust("1 minute"), { level: "Debug" }).pipe(
          Effect.map((lines) => lines.filter((line) => line.includes("The node"))),
        ),
        [],
      );
      const opening = Layer.succeed(Socket.WebSocketConstructor)(
        () => Object.assign(new EventTarget(), { readyState: 0, close() {} }) as WebSocket,
      );
      const lines = yield* logging(() =>
        TestClock.adjust("1 second").pipe(
          Effect.provide(alone(Transport.webSocket("ws://node.test")).pipe(Layer.provide(opening))),
        ),
      );
      assert.deepStrictEqual(lines, []);
    }),
  );

  it.effect("does not hold a secret URL, and names a plain one by its host", () =>
    Effect.gen(function* () {
      const said = (url: Transport.Url) => {
        const refusing = Layer.succeed(Socket.WebSocketConstructor)((at) => {
          throw new SyntaxError(`${at} is refused, as ${marker} is`);
        });
        return TestClock.adjust("1 second").pipe(
          Effect.provide(alone(Transport.webSocket(url)).pipe(Layer.provide(refusing))),
          Effect.andThen(Effect.logError("The call failed")),
          recorded,
        );
      };
      const secret = Redacted.make(`wss://${marker}.node.test/${marker}`, { label: "RPC_WS_URL" });
      const hidden = yield* said(secret);
      assertSealed({ ...hidden, written: "" });
      assert.include(
        hidden.logs,
        "<redacted:RPC_WS_URL> cannot be reached: <redacted:RPC_WS_URL> is refused, as <redacted:RPC_WS_URL> is. It is tried again",
      );
      const { logs } = yield* said("wss://node.test/v2/a-long-key");
      assert.include(logs, "node.test cannot be reached: node.test is refused");
      assert.notInclude(logs, "a-long-key");
    }),
  );
});
