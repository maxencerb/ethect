/**
 * The relay every wallet is on, as it was seen to behave in December 2026, behind a
 * `WebSocketConstructor` of this process:
 *
 * ```text
 * a topic is of two clients       a third one is told `true` for all it asks, and hears nothing
 * a client has several sockets    one of them gets the messages of a topic, until it closes
 * a message is kept               for its ttl, until the other client acknowledged it
 *                                 one that was not comes again when that client subscribes anew,
 *                                 on that socket too
 * a client never hears itself     and a message published twice is delivered twice
 * what cannot be read             is answered with the id 0
 * a message of 106,496 characters is the longest it takes, but for a request (1108): 399,000
 * ```
 */
import { Clock, Effect, Layer, Result } from "effect";
import * as Base64Url from "effect/encoding/Base64Url";
import { Socket } from "effect/socket";
import { TestClock } from "effect/testing";
import * as Read from "../../src/protocol/read.ts";

type Listener = (event: any) => void;

interface Kept {
  readonly message: string;
  readonly tag: number;
  readonly publishedAt: number;
  readonly until: number;
  readonly from: string;
  /** The sockets it was given to. */
  readonly given: Set<FakeSocket>;
  read: boolean;
}

interface Topic {
  readonly clients: Array<string>;
  /** The sockets that asked for its messages, in order. */
  readonly sockets: Set<FakeSocket>;
  readonly kept: Array<Kept>;
}

/** A frame a client sent. */
export interface Frame {
  readonly client: string;
  readonly id: unknown;
  readonly method?: string;
  readonly params?: any;
  readonly result?: unknown;
}

class FakeSocket {
  readyState = 0;
  readonly client: string;
  readonly url: URL;
  /** The messages given on this socket, by the id of the frame. */
  readonly given = new Map<number, Kept>();
  readonly #listeners = new Map<string, Set<Listener>>();
  readonly #relay: LiveRelay;

  constructor(relay: LiveRelay, url: string) {
    this.#relay = relay;
    this.url = new URL(url);
    const [, claims = ""] = (this.url.searchParams.get("auth") ?? "").split(".");
    const token = Result.getOrElse(Base64Url.decodeString(claims), () => "{}");
    this.client = Read.text(Read.fields(Read.json(token))["iss"]);
    queueMicrotask(() => {
      if (relay.hanging) return;
      const unreachable = relay.unreachable || relay.away.has(this.client);
      if (this.readyState !== 0 || unreachable) {
        if (unreachable) this.shut(1006, "");
        return;
      }
      this.readyState = 1;
      this.#emit("open", {});
      if (relay.refusal === undefined) return;
      const { refusal } = relay;
      const message = typeof refusal === "string" ? refusal : refusal(this.url);
      this.say({ id: 0, jsonrpc: "2.0", error: { code: 3000, message } });
      this.shut(3000, message);
    });
  }

  addEventListener(type: string, listener: Listener): void {
    this.#listeners.set(type, (this.#listeners.get(type) ?? new Set()).add(listener));
  }
  removeEventListener(type: string, listener: Listener): void {
    this.#listeners.get(type)?.delete(listener);
  }
  #emit(type: string, event: object): void {
    for (const listener of this.#listeners.get(type) ?? []) listener(event);
  }

  send(data: string): void {
    if (this.readyState !== 1 || this.#dead) return;
    queueMicrotask(() => this.#relay.hear(this, data));
  }
  say(frame: object): void {
    const data = JSON.stringify(frame);
    queueMicrotask(() => this.#emit("message", { data }));
  }
  close(code = 1000): void {
    this.shut(code, "");
  }
  #dead = false;
  die(): void {
    this.#dead = true;
    this.#relay.leave(this);
  }
  shut(code: number, reason: string): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.#relay.leave(this);
    queueMicrotask(() => this.#emit("close", { code, reason }));
  }
}

const error = (code: number, message: string, data: string) => ({ code, message, data });
const HEX = /^[0-9a-f]{64}$/;

export class LiveRelay {
  readonly sockets = new Set<FakeSocket>();
  /** Every address a socket was opened at. */
  readonly dialed: Array<URL> = [];
  /** Every frame of every client, in order. */
  readonly frames: Array<Frame> = [];
  /** Why it closes a socket as soon as it opens: words, or those for the address it was opened at. */
  refusal: string | ((url: URL) => string) | undefined;
  /** No socket opens. */
  unreachable = false;
  /** A socket neither opens nor fails, as on a network that drops what goes out. */
  hanging = false;
  /** The sockets stay open, and nothing comes out of them. */
  silent = false;
  /** The methods it does as it is asked, and says nothing of. */
  readonly unanswered = new Set<string>();
  /** What it says to a method in place of doing it. */
  readonly saying = new Map<string, { readonly result: unknown } | { readonly error: object }>();
  readonly #topics = new Map<string, Topic>();
  readonly #now: () => number;
  #ids = 460_305_712_000_000;

  constructor(now: () => number) {
    this.#now = now;
  }

  /** What a program opens its sockets with, to reach this relay. */
  readonly layer = this.killable().layer;

  /** The same, for one tab of an app: with `kill`, its sockets are dead, and do not say so. */
  killable() {
    const own = new Set<FakeSocket>();
    let isDead = false;
    const layer = Layer.succeed(Socket.WebSocketConstructor)((url) => {
      const socket = new FakeSocket(this, String(url));
      this.dialed.push(socket.url);
      this.sockets.add(socket);
      own.add(socket);
      if (isDead) socket.die();
      return socket as unknown as WebSocket;
    });
    const kill = () => {
      isDead = true;
      for (const socket of own) socket.die();
    };
    return { layer, kill };
  }

  /** Closes every socket, as a network that is lost does. */
  drop(code = 1006, reason = ""): void {
    for (const socket of this.sockets) socket.shut(code, reason);
  }

  /**
   * The clients with no network: no socket of theirs opens, and one that was open is dead, and does
   * not say so.
   */
  readonly away = new Set<string>();
  lose(client: string): void {
    this.away.add(client);
    for (const socket of this.sockets) if (socket.client === client) socket.die();
  }

  /** What clients asked, method by method. */
  asked(method: string): ReadonlyArray<Frame> {
    return this.frames.filter((frame) => frame.method === method);
  }

  /** How many messages of a topic nobody has acknowledged. */
  unread(topic: string): number {
    return this.#topics.get(topic)?.kept.filter(({ read }) => !read).length ?? 0;
  }

  leave(socket: FakeSocket): void {
    this.sockets.delete(socket);
    for (const [name, topic] of this.#topics) {
      if (topic.sockets.delete(socket)) this.#deliver(name, topic);
    }
  }

  hear(socket: FakeSocket, data: string): void {
    if (this.silent || socket.readyState !== 1) return;
    const { id, method, params, result } = Read.fields(Read.json(data));
    this.frames.push({ client: socket.client, id, method: method as string, params, result });
    if (method === undefined) {
      const kept = socket.given.get(id as number);
      if (kept !== undefined && result === true) kept.read = true;
      return;
    }
    if (!Number.isSafeInteger(id) || String(id).length < 16) {
      return socket.say({
        id: 0,
        jsonrpc: "2.0",
        error: error(-32600, "Invalid request ID", "InvalidRequestId"),
      });
    }
    const said = this.saying.get(method as string);
    if (said !== undefined) return socket.say({ id, jsonrpc: "2.0", ...said });
    const outcome = this.#answer(socket, method as string, Read.fields(params));
    if (this.unanswered.has(method as string)) return;
    if (outcome === undefined) {
      return socket.say({
        id: 0,
        jsonrpc: "2.0",
        error: error(-32600, "Failed to deserialize request", "Serialization"),
      });
    }
    socket.say({ id, jsonrpc: "2.0", ...outcome });
  }

  #topic(name: string): Topic {
    const topic = this.#topics.get(name) ?? { clients: [], sockets: new Set(), kept: [] };
    this.#topics.set(name, topic);
    return topic;
  }

  /** Whether a client is one of the two of a topic, which it becomes when there is room. */
  #enters(topic: Topic, client: string): boolean {
    if (topic.clients.includes(client)) return true;
    if (topic.clients.length === 2) return false;
    topic.clients.push(client);
    return true;
  }

  #answer(
    socket: FakeSocket,
    method: string,
    params: { readonly [key: string]: unknown },
  ): { readonly result: unknown } | { readonly error: object } | undefined {
    switch (method) {
      case "irn_subscribe":
      case "irn_batchSubscribe": {
        const names = method === "irn_subscribe" ? [params["topic"]] : params["topics"];
        if (!Array.isArray(names)) return undefined;
        if (names.length > 500) {
          return {
            error: error(-32600, "The batch contains too many items", "BatchLimitExceeded"),
          };
        }
        if (names.some((name) => typeof name !== "string" || !HEX.test(name))) {
          return { error: error(-32600, "Topic decoding failed", "InvalidTopic") };
        }
        for (const name of names as ReadonlyArray<string>) {
          const topic = this.#topic(name);
          if (!this.#enters(topic, socket.client)) continue;
          topic.sockets.add(socket);
          for (const kept of topic.kept) kept.given.delete(socket);
          queueMicrotask(() => queueMicrotask(() => this.#deliver(name, topic)));
        }
        const ids = names.map(() => "ab".repeat(32));
        return { result: method === "irn_subscribe" ? ids[0] : ids };
      }
      case "irn_unsubscribe": {
        this.#topics.get(params["topic"] as string)?.sockets.delete(socket);
        return { result: true };
      }
      case "irn_publish": {
        const { message, tag, topic: name, ttl } = params;
        if (typeof name !== "string" || typeof message !== "string") return undefined;
        if (typeof ttl !== "number" || typeof tag !== "number") return undefined;
        const most = tag === 1108 ? 399_000 : 106_496;
        if (message.length > most) {
          const why = `Message: PayloadSizeLimitExceeded(${most})`;
          return { error: error(-32600, why, "PayloadSizeExceeded") };
        }
        if (ttl < 30) return { error: error(-32000, "Message: TtlTooShort", "TtlTooShort") };
        if (ttl > 2_592_000) return { error: error(-32000, "Message: TtlTooLong", "TtlTooLong") };
        const topic = this.#topic(name);
        if (!this.#enters(topic, socket.client)) {
          return { error: error(-32000, "Not a participant", "NotParticipant") };
        }
        const now = this.#now();
        topic.kept.push({
          message,
          tag,
          publishedAt: Math.floor(now / 1000),
          until: now + ttl * 1000,
          from: socket.client,
          given: new Set(),
          read: false,
        });
        this.#deliver(name, topic);
        return { result: true };
      }
      default:
        return undefined;
    }
  }

  #deliver(name: string, topic: Topic): void {
    for (const kept of topic.kept) {
      if (kept.read || kept.until <= this.#now()) continue;
      const socket = [...topic.sockets].find(({ client }) => client !== kept.from);
      if (socket === undefined || kept.given.has(socket)) continue;
      kept.given.add(socket);
      const id = ++this.#ids;
      socket.given.set(id, kept);
      const { message, publishedAt, tag } = kept;
      socket.say({
        id,
        jsonrpc: "2.0",
        method: "irn_subscription",
        params: {
          id: "ab".repeat(32),
          data: { topic: name, message, publishedAt, ...(tag === 0 ? {} : { tag }) },
        },
      });
    }
  }
}

/** When a test starts, in milliseconds: the relay takes no id that is shorter than one of today. */
export const START = 1_798_069_190_000;

export const make = Effect.andThen(
  TestClock.setTime(START),
  Clock.clockWith((clock) =>
    Effect.sync(() => new LiveRelay(() => clock.currentTimeMillisUnsafe())),
  ),
);
