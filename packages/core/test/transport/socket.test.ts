import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Schedule, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Socket } from "effect/socket";
import { Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { dateSet, ways } from "../harness/dateSet.ts";
import * as MockSocket from "../harness/mockSocket.ts";
import { header, until } from "../harness/pushers.ts";
import { alone } from "../harness/transports.ts";

/** A node that answers calls with their id, and `eth_subscribe` with a new subscription id. */
const node = (options?: { readonly silent?: ReadonlyArray<string> }) => {
  let subscriptions = 0;
  return MockSocket.make((message) => {
    if (options?.silent?.includes(message.method)) return undefined;
    const result =
      message.method === "eth_subscribe"
        ? `0xsub${++subscriptions}`
        : message.method === "eth_unsubscribe"
          ? true
          : `0x${message.id.toString(16)}`;
    return { jsonrpc: "2.0", id: message.id, result };
  });
};

const sent = (socket: MockSocket.MockSocket, method: string) =>
  until(() => socket.sent.some((message) => message.method === method));

const over = (socket: MockSocket.MockSocket, options?: Transport.SocketOptions) =>
  Effect.provide(alone(Transport.ipc(options)).pipe(Layer.provide(socket.layer)));

const reason = <A, R>(
  effect: Effect.Effect<A, Transport.Error | { readonly _tag: "CodecError" }, R>,
) =>
  Effect.flip(effect).pipe(
    Effect.map((error) => (error._tag === "TransportError" ? error.reason._tag : error._tag)),
  );

const notification = (subscription: string, number: number) => ({
  jsonrpc: "2.0",
  method: "eth_subscription",
  params: { subscription, result: header(number) },
});

const numbers = Stream.map(Eth.subscribe.newHeads(), (head) => head.number);

/** A reconnect schedule of a second between attempts, that ends after `retries`. */
const bounded = (retries: number) =>
  Schedule.max([Schedule.spaced("1 second"), Schedule.recurs(retries)]);

const answer = (message: { readonly id: unknown }, result: unknown) => ({
  jsonrpc: "2.0",
  id: message.id,
  result,
});

describe("socket transport", () => {
  it.effect("matches answers to calls by id, in any order", () =>
    Effect.gen(function* () {
      const held: Array<any> = [];
      const socket = MockSocket.make((message) => void held.push(message));
      yield* Effect.gen(function* () {
        const calls = yield* Effect.forkChild(
          Effect.all([Eth.blockNumber(), Eth.gasPrice(), Eth.chainId()], {
            concurrency: "unbounded",
          }),
        );
        yield* until(() => held.length === 3);
        for (const message of held.reverse()) socket.push(answer(message, `0x${message.id + 1}`));
        assert.deepStrictEqual(yield* Fiber.join(calls), [1n, 2n, 3]);
      }).pipe(over(socket));
      assert.deepStrictEqual(socket.sent[0], {
        jsonrpc: "2.0",
        id: 0,
        method: "eth_blockNumber",
        params: [],
      });
    }),
  );

  it.effect("takes an id echoed as a string for the call's", () =>
    Effect.gen(function* () {
      const socket = MockSocket.make((message) => answer({ id: String(message.id) }, "0x7"));
      assert.strictEqual(yield* Eth.blockNumber().pipe(over(socket)), 7n);
    }),
  );

  it.effect("gives an error that names no call to the one call waiting", () =>
    Effect.gen(function* () {
      const unreadable = { code: -32600, message: "Invalid Request" };
      const socket = MockSocket.make((message) =>
        message.method === "eth_blockNumber"
          ? { jsonrpc: "2.0", id: null, error: unreadable }
          : undefined,
      );
      yield* Effect.gen(function* () {
        // a call given up before its answer is not waiting any more
        const abandoned = yield* Effect.forkChild(Eth.gasPrice());
        yield* sent(socket, "eth_gasPrice");
        yield* Fiber.interrupt(abandoned);
        const error = yield* Effect.flip(Eth.blockNumber());
        assert.deepInclude(error, { _tag: "RpcError", ...unreadable });
      }).pipe(over(socket));
    }),
  );

  it.effect("leaves an error that names no call alone when several calls wait", () =>
    Effect.gen(function* () {
      const held: Array<any> = [];
      const socket = MockSocket.make((message) => void held.push(message));
      yield* Effect.gen(function* () {
        const calls = yield* Effect.forkChild(
          Effect.all([Eth.blockNumber(), Eth.gasPrice()], { concurrency: "unbounded" }),
        );
        yield* until(() => held.length === 2);
        socket.push({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid" } });
        for (const message of held) socket.push(answer(message, "0x1"));
        assert.deepStrictEqual(yield* Fiber.join(calls), [1n, 1n]);
      }).pipe(over(socket));
    }),
  );

  it.effect("fails only the call named by a message that is not JSON-RPC", () =>
    Effect.gen(function* () {
      const held: Array<any> = [];
      const socket = MockSocket.make((message) => void held.push(message));
      yield* Effect.gen(function* () {
        const calls = yield* Effect.forkChild(
          Effect.all(
            [
              Effect.result(Eth.blockNumber()),
              reason(Eth.gasPrice()),
              Effect.result(Eth.chainId()),
            ],
            { concurrency: "unbounded" },
          ),
        );
        yield* until(() => held.length === 3);
        socket.push({ jsonrpc: "2.0", id: held[1].id, error: "rate limited" });
        // what names no call is nobody's
        socket.push({ hello: "world" });
        socket.push(answer(held[0], "0x1"));
        socket.push(answer(held[2], "0x2"));
        const [first, second, third] = yield* Fiber.join(calls);
        assert.isTrue(first._tag === "Success" && first.success === 1n);
        assert.strictEqual(second, "MalformedResponse");
        assert.isTrue(third._tag === "Success" && third.success === 2);
        assert.strictEqual(socket.connections(), 1);
      }).pipe(over(socket));
    }),
  );

  it.effect("an answer whose id is an object is nobody's, whatever is in it", () =>
    Effect.gen(function* () {
      const socket = node({ silent: ["eth_gasPrice"] });
      yield* Effect.gen(function* () {
        const inFlight = yield* Effect.forkChild(Eth.gasPrice());
        yield* sent(socket, "eth_gasPrice");
        const { id } = socket.sent.at(-1);
        // no text can be made of it
        socket.push({ id: { toString: 1, valueOf: 1 }, result: "0x1" });
        socket.push({ id: [id], result: "0x2" });
        socket.push({ id, result: "0x3" });
        assert.strictEqual(yield* Fiber.join(inFlight), 3n);
        assert.strictEqual(socket.connections(), 1);
      }).pipe(over(socket));
    }),
  );

  it.effect("starts over on a new connection after a bracket that closes nothing", () =>
    Effect.gen(function* () {
      const socket = node({ silent: ["eth_gasPrice"] });
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("5 seconds");
        const inFlight = yield* Effect.forkChild(reason(Eth.gasPrice()));
        yield* sent(socket, "eth_gasPrice");
        socket.pushText("}");
        assert.strictEqual(yield* Fiber.join(inFlight), "MalformedResponse");
        assert.isAtLeast(Number(yield* Eth.blockNumber()), 1);
        assert.strictEqual(socket.connections(), 2);
      }).pipe(over(socket));
    }),
  );

  it.effect("starts over on a new connection after text that is not JSON", () =>
    Effect.gen(function* () {
      const socket = node({ silent: ["eth_gasPrice"] });
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("5 seconds");
        const inFlight = yield* Effect.forkChild(reason(Eth.gasPrice()));
        yield* sent(socket, "eth_gasPrice");
        socket.pushText("{not json}\n");
        assert.strictEqual(yield* Fiber.join(inFlight), "MalformedResponse");
        assert.strictEqual(typeof (yield* Eth.blockNumber()), "bigint");
        assert.strictEqual(socket.connections(), 2);
      }).pipe(over(socket));
    }),
  );
});

describe("socket reconnection", () => {
  it.effect("replaces a connection that had lasted at once, failing the calls in flight", () =>
    Effect.gen(function* () {
      const socket = node({ silent: ["eth_gasPrice"] });
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Eth.blockNumber(), 0n);
        yield* TestClock.adjust("5 seconds");
        const inFlight = yield* Effect.forkChild(reason(Eth.gasPrice()));
        yield* sent(socket, "eth_gasPrice");
        socket.drop();
        assert.strictEqual(yield* Fiber.join(inFlight), "ConnectionLost");
        // the next call waits for the new connection and goes through
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
        assert.strictEqual(socket.connections(), 2);
      }).pipe(over(socket));
    }),
  );

  for (const [name, millis] of ways) {
    it.effect(`tells how long a connection lasted, when the date is set ${name}`, () =>
      Effect.gen(function* () {
        const date = yield* dateSet;
        const socket = node({ silent: ["eth_gasPrice"] });
        /** Drops the connection with the date moved, and waits until the transport knows. */
        const dropped = (skew: number) =>
          Effect.gen(function* () {
            const inFlight = yield* Effect.forkChild(reason(Eth.gasPrice()), {
              startImmediately: true,
            });
            yield* date.by(skew);
            socket.drop();
            assert.strictEqual(yield* Fiber.join(inFlight), "ConnectionLost");
          });
        yield* Effect.gen(function* () {
          yield* Eth.blockNumber();
          // it did not last: the next one waits for the schedule
          yield* dropped(millis);
          assert.strictEqual(yield* reason(Eth.blockNumber()), "Unreachable");
          yield* TestClock.adjust("1 second");
          yield* Eth.blockNumber();
          // this one did, and another is made at once
          yield* TestClock.adjust("5 seconds");
          yield* dropped(2 * millis);
          yield* Eth.blockNumber();
          assert.strictEqual(socket.connections(), 3);
        }).pipe(over(socket), date.provide);
      }),
    );
  }

  it.effect("paces reconnection to a node that closes every connection it accepts", () =>
    Effect.gen(function* () {
      const socket = node();
      socket.closesOnOpen = true;
      yield* Effect.gen(function* () {
        yield* until(() => socket.connections() === 1);
        assert.strictEqual(yield* reason(Eth.blockNumber()), "Unreachable");
        // the default schedule: 500 ms, then half as long again each time, up to 5 s
        yield* TestClock.adjust("499 millis");
        assert.strictEqual(socket.connections(), 1);
        yield* TestClock.adjust("1 millis");
        assert.strictEqual(socket.connections(), 2);
        yield* TestClock.adjust("1 minute");
        assert.isBelow(socket.connections(), 20);
      }).pipe(over(socket));
    }),
  );

  it.effect("fails calls at once while the node cannot be reached, and recovers", () =>
    Effect.gen(function* () {
      const socket = node();
      socket.reachable = false;
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* reason(Eth.blockNumber()), "Unreachable");
        assert.strictEqual(yield* reason(Eth.blockNumber()), "Unreachable");
        socket.reachable = true;
        yield* TestClock.adjust("1 second");
        assert.strictEqual(typeof (yield* Eth.blockNumber()), "bigint");
      }).pipe(over(socket, { reconnect: Schedule.spaced("1 second") }));
    }),
  );

  it.effect("fails calls, instead of leaving them waiting, when opening the socket dies", () =>
    Effect.gen(function* () {
      const socket = node();
      socket.broken = new SyntaxError("Invalid URL");
      yield* Effect.gen(function* () {
        const error = yield* Effect.flip(Eth.blockNumber());
        assert.isTrue(error._tag === "TransportError" && error.reason._tag === "Unreachable");
        assert.strictEqual(error._tag === "TransportError" && error.cause, socket.broken);
        socket.broken = undefined;
        yield* TestClock.adjust("500 millis");
        assert.strictEqual(typeof (yield* Eth.blockNumber()), "bigint");
      }).pipe(over(socket));
    }),
  );

  it.effect("never says that a call was not sent, once the connection had opened", () =>
    Effect.gen(function* () {
      const socket = node({ silent: ["eth_sendRawTransaction"] });
      yield* Effect.gen(function* () {
        const { request } = yield* Transport.Transport;
        const inFlight = yield* Effect.forkChild(
          Effect.flip(request("eth_sendRawTransaction", ["0x"])),
        );
        yield* sent(socket, "eth_sendRawTransaction");
        socket.breaks(new RangeError("a bug of the socket"));
        const error = yield* Fiber.join(inFlight);
        assert.deepInclude(error, {
          reason: { _tag: "ConnectionLost" },
          message: "The socket closed before the node answered: a bug of the socket",
        });
        yield* TestClock.adjust("500 millis");
        assert.strictEqual(typeof (yield* Eth.blockNumber()), "bigint");
      }).pipe(over(socket));
    }),
  );

  it.effect("gives up when the reconnect schedule ends", () =>
    Effect.gen(function* () {
      const socket = node();
      yield* Effect.gen(function* () {
        const heads = yield* Effect.forkChild(reason(Stream.runDrain(numbers)));
        yield* sent(socket, "eth_subscribe");
        socket.reachable = false;
        socket.drop();
        yield* TestClock.adjust("3 seconds");
        assert.strictEqual(yield* Fiber.join(heads), "Unreachable");
        assert.strictEqual(yield* reason(Eth.blockNumber()), "Unreachable");
        socket.reachable = true;
        yield* TestClock.adjust("1 minute");
        assert.strictEqual(yield* reason(Eth.blockNumber()), "Unreachable");
      }).pipe(over(socket, { reconnect: bounded(2) }));
    }),
  );

  it.effect("starts the schedule over after a connection that had lasted", () =>
    Effect.gen(function* () {
      const socket = node();
      socket.reachable = false;
      yield* Effect.gen(function* () {
        // one retry spent to get the first connection
        yield* until(() => socket.connections() === 0);
        socket.reachable = true;
        yield* TestClock.adjust("1 second");
        assert.strictEqual(typeof (yield* Eth.blockNumber()), "bigint");
        yield* TestClock.adjust("5 seconds");
        // the node goes away again: the one retry is there to be spent again
        socket.reachable = false;
        socket.drop();
        assert.strictEqual(yield* reason(Eth.blockNumber()), "Unreachable");
        socket.reachable = true;
        yield* TestClock.adjust("1 second");
        assert.strictEqual(typeof (yield* Eth.blockNumber()), "bigint");
      }).pipe(over(socket, { reconnect: bounded(1) }));
    }),
  );

  it.effect("keeps an idle connection alive, and replaces it when the node stops answering", () =>
    Effect.gen(function* () {
      let answering = true;
      const socket = MockSocket.make((message) => (answering ? answer(message, "1") : undefined));
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("30 seconds");
        assert.deepStrictEqual(
          socket.sent.map((message) => message.method),
          ["net_version"],
        );
        answering = false;
        yield* TestClock.adjust("30 seconds");
        assert.strictEqual(socket.connections(), 1);
        yield* TestClock.adjust("30 seconds");
        assert.strictEqual(socket.connections(), 2);
      }).pipe(over(socket, { keepAlive: "30 seconds" }));
    }),
  );
});

describe("a socket whose server answers in order", () => {
  /** A server that answers `slow` when it is told to, and the calls after it no sooner. */
  const inOrder = () => {
    let held: Array<any> | undefined;
    const socket = MockSocket.make((message) => {
      if (message.method === "slow") held = [];
      if (held === undefined) return answer(message, "0x1");
      held.push(message);
      return undefined;
    });
    return {
      socket,
      release: () => {
        for (const message of held ?? []) socket.push(answer(message, "0x1"));
        held = undefined;
      },
    };
  };
  const slow = Transport.Transport.use((transport) => transport.request("slow", [])).pipe(
    Effect.provideService(Transport.Timeout, "5 minutes"),
  );

  it.effect("is not given up while a call that may take longer waits on it", () =>
    Effect.gen(function* () {
      const { socket, release } = inOrder();
      yield* Effect.gen(function* () {
        const trace = yield* Effect.forkChild(slow);
        yield* TestClock.adjust("4 minutes");
        assert.strictEqual(socket.connections(), 1);
        // one keep-alive call is under way, and no second one is sent after it
        assert.lengthOf(
          socket.sent.filter(({ method }) => method === "net_version"),
          1,
        );
        release();
        assert.strictEqual(yield* Fiber.join(trace), "0x1");
        yield* TestClock.adjust("2 minutes");
        assert.strictEqual(socket.connections(), 1);
      }).pipe(over(socket, { keepAlive: "30 seconds" }));
    }),
  );

  it.effect("is given up once that call was, and it still says nothing", () =>
    Effect.gen(function* () {
      const { socket } = inOrder();
      yield* Effect.gen(function* () {
        const trace = yield* Effect.forkChild(reason(slow));
        yield* TestClock.adjust("4 minutes");
        // what is sent after the keep-alive call does not hold the connection
        const later = yield* Effect.forkChild(
          reason(Eth.blockNumber()).pipe(Effect.provideService(Transport.Timeout, "1 day")),
        );
        yield* TestClock.adjust("90 seconds");
        assert.strictEqual(yield* Fiber.join(trace), "Timeout");
        assert.strictEqual(yield* Fiber.join(later), "ConnectionLost");
        assert.strictEqual(socket.connections(), 2);
      }).pipe(over(socket, { keepAlive: "30 seconds" }));
    }),
  );
});

describe("socket calls that nobody waits for", () => {
  it.effect("leave nothing: the error that names no call is the one of the call that waits", () =>
    Effect.gen(function* () {
      const socket = node({ silent: ["eth_blockNumber", "eth_gasPrice"] });
      yield* Effect.gen(function* () {
        const late = yield* Effect.forkChild(
          reason(Eth.gasPrice()).pipe(Effect.provideService(Transport.Timeout, "1 second")),
        );
        yield* TestClock.adjust("1 second");
        assert.strictEqual(yield* Fiber.join(late), "Timeout");
        const waiting = yield* Effect.forkChild(reason(Eth.blockNumber()));
        yield* sent(socket, "eth_blockNumber");
        socket.push({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
        assert.strictEqual(yield* Fiber.join(waiting), "RpcError");
      }).pipe(over(socket));
    }),
  );
});

describe("socket subscriptions", () => {
  it.effect("a node that does not answer eth_subscribe is late as for any call", () =>
    Effect.gen(function* () {
      const socket = node({ silent: ["eth_subscribe"] });
      yield* Effect.gen(function* () {
        const heads = yield* Effect.forkChild(reason(Stream.runDrain(numbers)));
        yield* sent(socket, "eth_subscribe");
        yield* TestClock.adjust("29 seconds");
        assert.isUndefined(heads.pollUnsafe());
        yield* TestClock.adjust("1 second");
        assert.strictEqual(yield* Fiber.join(heads), "Timeout");
      }).pipe(over(socket));
    }),
  );

  it.effect("streams the items of its subscription only, then unsubscribes", () =>
    Effect.gen(function* () {
      const socket = node();
      yield* Effect.gen(function* () {
        const heads = yield* numbers.pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
        yield* sent(socket, "eth_subscribe");
        socket.push(notification("0xother", 9));
        socket.push(notification("0xsub1", 1));
        socket.push(notification("0xsub1", 2));
        assert.deepStrictEqual(yield* Fiber.join(heads), [1n, 2n]);
        yield* sent(socket, "eth_unsubscribe");
      }).pipe(over(socket));
      assert.deepStrictEqual(
        socket.sent.map(({ method, params }) => [method, params]),
        [
          ["eth_subscribe", ["newHeads"]],
          ["eth_unsubscribe", ["0xsub1"]],
        ],
      );
    }),
  );

  it.effect("does not miss an item pushed right behind the answer to eth_subscribe", () =>
    Effect.gen(function* () {
      const socket = MockSocket.make((message, node) => {
        // the answer and the first item, before the subscriber can run in between
        node.push(answer(message, "0xsub1"));
        node.push(notification("0xsub1", 1));
        return undefined;
      });
      const heads = yield* numbers.pipe(Stream.take(1), Stream.runCollect, over(socket));
      assert.deepStrictEqual(heads, [1n]);
    }),
  );

  it.effect("subscribes again after a reconnection and carries on", () =>
    Effect.gen(function* () {
      const socket = node();
      yield* Effect.gen(function* () {
        let read = 0;
        const heads = yield* numbers.pipe(
          Stream.tap(() => Effect.sync(() => read++)),
          Stream.take(3),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* sent(socket, "eth_subscribe");
        socket.push(notification("0xsub1", 1));
        yield* until(() => read === 1);
        yield* TestClock.adjust("5 seconds");
        socket.drop();
        yield* until(() => socket.sent.length === 2);
        // the old id means nothing on the new connection
        socket.push(notification("0xsub1", 99));
        socket.push(notification("0xsub2", 2));
        socket.push(notification("0xsub2", 3));
        assert.deepStrictEqual(yield* Fiber.join(heads), [1n, 2n, 3n]);
        yield* sent(socket, "eth_unsubscribe");
      }).pipe(over(socket));
      assert.deepStrictEqual(
        socket.sent.map(({ method, params }) => [method, params]),
        [
          ["eth_subscribe", ["newHeads"]],
          ["eth_subscribe", ["newHeads"]],
          ["eth_unsubscribe", ["0xsub2"]],
        ],
      );
    }),
  );

  it.effect("survives the connection ending while eth_subscribe is unanswered", () =>
    Effect.gen(function* () {
      const socket = MockSocket.make((message, node) =>
        // the first connection never answers the subscription
        node.connections() === 1 ? undefined : answer(message, "0xsub2"),
      );
      yield* Effect.gen(function* () {
        const heads = yield* numbers.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild);
        yield* sent(socket, "eth_subscribe");
        socket.drop();
        yield* TestClock.adjust("1 second");
        yield* until(() => socket.sent.length === 2);
        socket.push(notification("0xsub2", 4));
        assert.deepStrictEqual(yield* Fiber.join(heads), [4n]);
      }).pipe(over(socket, { reconnect: Schedule.spaced("1 second") }));
    }),
  );

  it.effect("a subscription opened while the node is away waits, and is issued once", () =>
    Effect.gen(function* () {
      const socket = node();
      socket.reachable = false;
      yield* Effect.gen(function* () {
        const heads = yield* numbers.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild);
        yield* TestClock.adjust("500 millis");
        assert.deepStrictEqual(socket.sent, []);
        socket.reachable = true;
        yield* TestClock.adjust("1 second");
        yield* sent(socket, "eth_subscribe");
        socket.push(notification("0xsub1", 5));
        assert.deepStrictEqual(yield* Fiber.join(heads), [5n]);
        yield* sent(socket, "eth_unsubscribe");
      }).pipe(over(socket, { reconnect: Schedule.spaced("1 second") }));
      assert.deepStrictEqual(
        socket.sent.map(({ method }) => method),
        ["eth_subscribe", "eth_unsubscribe"],
      );
    }),
  );

  it.effect("unsubscribes a subscription cancelled before the node answered", () =>
    Effect.gen(function* () {
      const held: Array<any> = [];
      const socket = MockSocket.make((message) =>
        message.method === "eth_subscribe" ? void held.push(message) : answer(message, true),
      );
      yield* Effect.gen(function* () {
        const heads = yield* Effect.forkChild(Stream.runDrain(numbers));
        yield* until(() => held.length === 1);
        yield* Fiber.interrupt(heads);
        socket.push(answer(held[0], "0xlate"));
        yield* sent(socket, "eth_unsubscribe");
        assert.deepStrictEqual(socket.sent.at(-1).params, ["0xlate"]);
      }).pipe(over(socket));
    }),
  );

  it.effect("fails the stream with the node's error when it refuses the subscription", () =>
    Effect.gen(function* () {
      const socket = MockSocket.make((message) => ({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32601, message: "Method not found" },
      }));
      const error = yield* Effect.flip(Stream.runDrain(numbers)).pipe(over(socket));
      assert.isTrue(error._tag === "RpcError" && error.reason._tag === "MethodNotFound");
    }),
  );

  it.effect("fails the stream with a CodecError on an item of the wrong shape", () =>
    Effect.gen(function* () {
      const socket = node();
      yield* Effect.gen(function* () {
        const heads = yield* Effect.forkChild(reason(Stream.runDrain(numbers)));
        yield* sent(socket, "eth_subscribe");
        socket.push({
          jsonrpc: "2.0",
          method: "eth_subscription",
          params: { subscription: "0xsub1", result: 1 },
        });
        assert.strictEqual(yield* Fiber.join(heads), "CodecError");
      }).pipe(over(socket));
    }),
  );
});

describe("what a socket keeps", () => {
  it.effect("a message longer than what is read ends the connection, and the next one works", () =>
    Effect.gen(function* () {
      const socket = node({ silent: ["eth_gasPrice"] });
      yield* Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(Effect.flip(Eth.gasPrice()));
        yield* sent(socket, "eth_gasPrice");
        // it never ends, so there is no whole message to refuse
        socket.pushText(`{"jsonrpc":"2.0","id":0,"result":"0x`);
        for (let i = 0; i < 10; i++) socket.pushText("0".repeat(100));
        const error = yield* Fiber.join(waiting);
        assert.strictEqual(
          error._tag === "TransportError" && error.reason._tag,
          "MalformedResponse",
        );
        assert.include(error.message, "more than 500 bytes");
        assert.include(error.message, "maxAnswerBytes");
        yield* TestClock.adjust("1 second");
        assert.isDefined(yield* Eth.chainId());
        assert.strictEqual(socket.connections(), 2);
      }).pipe(over(socket, { maxAnswerBytes: 500 }));
    }),
  );

  it.effect("a limit that is no number is the one by default: a subscription has its items", () =>
    Effect.gen(function* () {
      const socket = node();
      const subscribed = () =>
        socket.sent.filter(({ method }) => method === "eth_subscribe").length;
      yield* Effect.gen(function* () {
        const first = yield* numbers.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild);
        yield* sent(socket, "eth_subscribe");
        yield* Eth.chainId();
        socket.push(notification("0xsub1", 7));
        yield* until(() => first.pollUnsafe() !== undefined || subscribed() > 1);
        assert.strictEqual(subscribed(), 1, "it was taken again");
        assert.deepStrictEqual(yield* Fiber.join(first), [7n]);
      }).pipe(over(socket, { maxAnswerBytes: Number(undefined) }));
    }),
  );

  it.effect("the reader of a quiet subscription is not behind when another is busy", () =>
    Effect.gen(function* () {
      const socket = node();
      yield* Effect.gen(function* () {
        const quiet = yield* numbers.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild);
        yield* sent(socket, "eth_subscribe");
        yield* Eth.chainId();
        for (let number = 1; number <= 12_000; number++)
          socket.push(notification("0xsub7", number));
        socket.push(notification("0xsub1", 7));
        assert.deepStrictEqual(yield* Fiber.join(quiet), [7n]);
      }).pipe(over(socket));
    }),
  );
});

describe("Transport.webSocket", () => {
  it.live.each(["http://127.0.0.1:1", "ws://127.0.0.1:1"])(
    "fails calls over %s instead of leaving them waiting",
    (url) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(Eth.chainId()).pipe(
          Effect.provide(alone(Transport.webSocket(url))),
          Effect.provide(Socket.layerWebSocketConstructorGlobal),
        );
        assert.isTrue(error._tag === "TransportError" && error.reason._tag === "Unreachable");
      }),
  );
});
