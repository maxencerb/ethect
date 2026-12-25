import { Effect, Layer, Option, Stream } from "effect";
import { Socket } from "effect/socket";
import { Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import * as MockSocket from "./mockSocket.ts";
import { alone } from "./transports.ts";

const hex = (value: number) => `0x${value.toString(16)}`;

/** Lets the other fibers run until `condition` holds. Everything here is in memory. */
export const until = (condition: () => boolean) =>
  Effect.repeat(Effect.yieldNow, { until: () => condition() });

/** A head as a node pushes it, at a height. */
export const header = (number: number) => ({
  hash: null,
  parentHash: `0x${"00".repeat(32)}`,
  sha3Uncles: `0x${"00".repeat(32)}`,
  miner: `0x${"00".repeat(20)}`,
  stateRoot: `0x${"00".repeat(32)}`,
  transactionsRoot: `0x${"00".repeat(32)}`,
  receiptsRoot: `0x${"00".repeat(32)}`,
  logsBloom: null,
  number: hex(number),
  gasLimit: "0x0",
  gasUsed: "0x0",
  timestamp: "0x0",
  extraData: "0x",
});

/**
 * A node behind a socket, as a transport that pushes. It is on chain 1, and gives each
 * subscription an id that says who took it: `0xa1` is the first of the node named `a`.
 */
export const pusher = (name: string) => {
  let subscriptions = 0;
  const socket = MockSocket.make((message) => {
    const result =
      message.method === "eth_chainId"
        ? "0x1"
        : message.method === "eth_subscribe"
          ? `0x${name}${++subscriptions}`
          : message.method === "eth_unsubscribe"
            ? true
            : `0x${name}`;
    return { jsonrpc: "2.0", id: message.id, result };
  });
  const sent = (method: string) => socket.sent.filter((message) => message.method === method);
  /** Pushes something under the subscription the node gave last. */
  const pushResult = (result: unknown) =>
    socket.push({
      jsonrpc: "2.0",
      method: "eth_subscription",
      params: { subscription: `0x${name}${subscriptions}`, result },
    });
  return {
    socket,
    sent,
    subscribed: () => sent("eth_subscribe").length,
    pushResult,
    /** Pushes a head under the subscription the node gave last. */
    push: (number: number) => pushResult(header(number)),
    /** The node goes away, and takes no connection until it is back. */
    lose: () => {
      socket.reachable = false;
      socket.drop();
    },
    connector: Transport.fromLayer(alone(Transport.ipc()).pipe(Layer.provide(socket.layer))),
  };
};

/** The heads a subscription gives, written down as they come. */
export const watching = Effect.gen(function* () {
  const seen: Array<bigint> = [];
  const fiber = yield* Eth.subscribe.newHeads().pipe(
    Stream.runForEach((head) => Effect.sync(() => seen.push(head.number!))),
    Effect.forkChild,
  );
  return { seen, fiber };
});

/** Whether the transport of a program pushes. */
export const canPush = Effect.map(Effect.serviceOption(Transport.Subscriptions), Option.isSome);

/**
 * A WebSocket that opens, to a node on chain 1 that says its URL in each error. It refuses
 * every call but `eth_chainId`, or takes subscriptions too when `subscribes`.
 */
class Fake extends EventTarget {
  readyState = 0;
  /** The methods it was sent, in order. */
  readonly sent: Array<string> = [];
  private subscriptions = 0;
  constructor(
    readonly url: string,
    private readonly subscribes: boolean,
  ) {
    super();
    queueMicrotask(() => {
      this.readyState = 1;
      this.dispatchEvent(new Event("open"));
    });
  }
  private receive(message: unknown) {
    queueMicrotask(() =>
      this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(message) })),
    );
  }
  send(text: string) {
    const { id, method } = JSON.parse(text);
    this.sent.push(method);
    this.receive(
      method === "eth_chainId"
        ? { jsonrpc: "2.0", id, result: "0x1" }
        : this.subscribes && method === "eth_subscribe"
          ? { jsonrpc: "2.0", id, result: `0xs${++this.subscriptions}` }
          : { jsonrpc: "2.0", id, error: { code: -32000, message: `No ${method} at ${this.url}` } },
    );
  }
  /** Pushes something under the subscription the node gave last. */
  push(result: unknown) {
    this.receive({
      jsonrpc: "2.0",
      method: "eth_subscription",
      params: { subscription: `0xs${this.subscriptions}`, result },
    });
  }
  close() {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code: 1000, reason: "" }));
  }
}

/** WebSockets to nodes on chain 1 that say their URL in each error, with those that were opened. */
const fakes = (subscribes: boolean) => {
  const opened: Array<Fake> = [];
  const layer = Layer.succeed(Socket.WebSocketConstructor)((url) => {
    const socket = new Fake(url, subscribes);
    opened.push(socket);
    return socket as unknown as globalThis.WebSocket;
  });
  return { opened, layer };
};

/** WebSockets to a node that refuses every call, and says its URL when it does. */
export const repeating = fakes(false).layer;

/** WebSockets to a node that takes subscriptions, and refuses every other call with its URL. */
export const subscribable = () => fakes(true);
