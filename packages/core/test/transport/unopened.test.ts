import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { NodeSocket } from "@effect/platform-node";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Schedule } from "effect";
import { TestClock } from "effect/testing";
import { Socket } from "effect/socket";
import { Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { alone } from "../harness/transports.ts";

// Why a socket that does not open, or does not last, is not there: as much as the platform tells.

/** What a call fails with over a `WebSocket` whose events are those `fail` gives it, and the next. */
const failingTwice = (
  fail: (socket: EventTarget) => void,
  onSend: (socket: EventTarget) => void = () => {},
) => {
  class Failing extends EventTarget {
    readyState = 0;
    send() {
      onSend(this);
    }
    constructor() {
      super();
      queueMicrotask(() => {
        if (this.readyState === 0) fail(this);
      });
    }
    close() {
      this.readyState = 3;
    }
  }
  const given = Layer.succeed(Socket.WebSocketConstructor)(
    () => new Failing() as unknown as WebSocket,
  );
  return Effect.all([Effect.flip(Eth.chainId()), Effect.flip(Eth.chainId())]).pipe(
    Effect.provide(alone(Transport.webSocket("wss://node.test/k3y")).pipe(Layer.provide(given))),
  );
};

const failing = (fail: (socket: EventTarget) => void) =>
  Effect.map(failingTwice(fail), ([first]) => first);

it.effect("a WebSocket goes to the address a `URL` holds, as to a text", () => {
  const seen: Array<string | URL> = [];
  const given = Layer.succeed(Socket.WebSocketConstructor)((url) => {
    seen.push(url);
    throw new Error("no socket");
  });
  const asked = (url: string | URL) =>
    Effect.flip(Eth.chainId()).pipe(
      Effect.provide(alone(Transport.webSocket(url)).pipe(Layer.provide(given))),
    );
  return Effect.gen(function* () {
    yield* asked(new URL("wss://node.test/k3y"));
    yield* asked("wss://node.test/k3y");
    assert.deepStrictEqual([...new Set(seen)], ["wss://node.test/k3y"]);
  });
});

const event = (type: string, fields: object) => Object.assign(new Event(type), fields);

const message = (error: { readonly message: string }) => error.message;

describe("a WebSocket that does not open", () => {
  it.effect.each([
    // as Effect's constructor over `ws` tells it
    ["the HTTP status", { message: "", error: { status: 401 } }, "HTTP status 401"],
    // as `ws` alone does
    [
      "what the error says",
      { message: "Unexpected server response: 429" },
      "Unexpected server response: 429",
    ],
    [
      "the reason of the system",
      {
        message: "",
        error: new Error("", { cause: new Error("connect ECONNREFUSED 127.0.0.1:1") }),
      },
      "connect ECONNREFUSED 127.0.0.1:1",
    ],
  ] as const)("says %s", ([, fields, why]) =>
    Effect.gen(function* () {
      const error = yield* failing((socket) => socket.dispatchEvent(event("error", fields)));
      assert.strictEqual(message(error), `node.test cannot be reached: ${why}`);
      assert.deepInclude(error._tag === "TransportError" && error.reason, {
        _tag: "Unreachable",
        unsent: true,
      });
    }),
  );

  it.effect("says that the platform gave no reason, as in a browser", () =>
    Effect.gen(function* () {
      const error = yield* failing((socket) => socket.dispatchEvent(new Event("error")));
      assert.strictEqual(
        message(error),
        "node.test cannot be reached, and the platform does not say why: the node is down, the URL is wrong, or the server refuses it (HTTP 401, 429)",
      );
    }),
  );

  it.effect("says that it took too long", () =>
    Effect.gen(function* () {
      const asking = yield* Effect.forkChild(failing(() => {}));
      yield* TestClock.adjust("10 seconds");
      assert.strictEqual(
        message(yield* Fiber.join(asking)),
        "node.test cannot be reached: it did not open in time",
      );
    }),
  );
});

describe("a WebSocket that closes", () => {
  it.effect("says the code and the words of the server, to the call it had and to the next", () =>
    Effect.gen(function* () {
      const [first, next] = yield* failingTwice(
        (socket) => socket.dispatchEvent(new Event("open")),
        (socket) => socket.dispatchEvent(event("close", { code: 1008, reason: "rate limited" })),
      );
      assert.strictEqual(
        message(first),
        "The socket closed before the node answered: closed with 1008: rate limited",
      );
      assert.strictEqual(
        message(next),
        "node.test cannot be reached: the last connection closed soon after it opened, closed with 1008: rate limited",
      );
    }),
  );

  it.effect("says no character that a terminal obeys", () =>
    Effect.gen(function* () {
      const reason = `${String.fromCharCode(27)}[2Jgone`;
      const [first] = yield* failingTwice(
        (socket) => socket.dispatchEvent(new Event("open")),
        (socket) => socket.dispatchEvent(event("close", { code: 1008, reason })),
      );
      assert.strictEqual(
        message(first),
        "The socket closed before the node answered: closed with 1008: <U+001B>[2Jgone",
      );
    }),
  );
});

describe("a WebSocket URL with a user and a password", () => {
  const authorization = `Basic ${btoa("me:p@ssword")}`;

  it.live("sends them where the constructor takes headers, and does not write them", () =>
    Effect.gen(function* () {
      const heard: Array<string | undefined> = [];
      const server = yield* Effect.acquireRelease(
        Effect.callback<ReturnType<typeof createServer>>((resume) => {
          const server = createServer();
          server.on("upgrade", ({ headers }, socket) => {
            heard.push(headers.authorization);
            socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
          });
          server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
        }),
        (server) => Effect.sync(() => server.close()),
      );
      const { port } = server.address() as AddressInfo;
      const over = alone(Transport.webSocket(`ws://me:p%40ssword@127.0.0.1:${port}/rpc`));
      const error = yield* Eth.chainId().pipe(
        Effect.flip,
        Effect.provide(over.pipe(Layer.provide(NodeSocket.layerWebSocketConstructor))),
      );
      assert.strictEqual(heard[0], authorization);
      assert.include(message(error), `127.0.0.1:${port} cannot be reached`);
      assert.notInclude(message(error), "ssword");
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["that takes no headers has the URL as it is", true],
    ["that takes them has the URL as it is, too", false],
  ] as const)("a constructor %s", ([, isThrowing]) =>
    Effect.gen(function* () {
      const url = "wss://me:p%40ssword@node.test/rpc";
      const asked: Array<unknown> = [];
      const given = Layer.succeed(Socket.WebSocketConstructor)((at, options) => {
        asked.push([at, options]);
        // as the `WebSocket` of a browser does: this is no list of protocols
        if (isThrowing && options !== undefined) throw new TypeError("not an iterable");
        const socket = new EventTarget();
        queueMicrotask(() => socket.dispatchEvent(new Event("error")));
        return Object.assign(socket, { close: () => {}, readyState: 0 }) as unknown as WebSocket;
      });
      const error = yield* Eth.chainId().pipe(
        Effect.flip,
        Effect.provide(
          alone(Transport.webSocket(url, { reconnect: Schedule.recurs(0) })).pipe(
            Layer.provide(given),
          ),
        ),
      );
      assert.include(message(error), "node.test cannot be reached");
      assert.deepStrictEqual(asked.slice(0, isThrowing ? 2 : 1), [
        [url, { headers: { authorization } }],
        ...(isThrowing ? [[url, undefined]] : []),
      ]);
    }),
  );

  it.effect("a URL with neither is given with no headers", () =>
    Effect.gen(function* () {
      const asked: Array<unknown> = [];
      const given = Layer.succeed(Socket.WebSocketConstructor)((_, options) => {
        asked.push(options);
        throw new Error("no socket");
      });
      yield* Effect.flip(Eth.chainId()).pipe(
        Effect.provide(alone(Transport.webSocket("wss://node.test")).pipe(Layer.provide(given))),
      );
      assert.isUndefined(asked[0]);
    }),
  );

  it.effect("each transport of a program opens its sockets with the constructor it was given", () =>
    Effect.gen(function* () {
      const asked: Array<string> = [];
      const over = (name: string) =>
        alone(Transport.webSocket(`wss://${name}.test`)).pipe(
          Layer.provide(
            Layer.succeed(Socket.WebSocketConstructor)((at) => {
              asked.push(`${name} opens ${new URL(at).host}`);
              throw new Error("no socket");
            }),
          ),
        );
      // the layers of one program are built with one of these: what they share is built once
      const memoMap = Layer.makeMemoMapUnsafe();
      const scope = yield* Effect.scope;
      for (const name of ["one", "two"]) {
        const built = yield* Layer.buildWithMemoMap(over(name), memoMap, scope);
        yield* Effect.flip(Eth.chainId()).pipe(Effect.provide(built));
      }
      assert.deepStrictEqual([...new Set(asked)], ["one opens one.test", "two opens two.test"]);
    }).pipe(Effect.scoped),
  );
});
