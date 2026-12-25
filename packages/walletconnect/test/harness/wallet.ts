/**
 * The wallet of a test: it scans a code and answers what the test has it answer. It is made of the
 * protocol alone, and says on the wire exactly what a test gives it, right or wrong.
 */
import { Clock, Deferred, Effect, Queue, Result, type Scope } from "effect";
import * as Channel from "../../src/protocol/channel.ts";
import { keyOf } from "../../src/protocol/hex.ts";
import * as Keys from "../../src/protocol/keys.ts";
import * as Messages from "../../src/protocol/messages.ts";
import * as Read from "../../src/protocol/read.ts";
import * as Uri from "../../src/protocol/uri.ts";
import type { Relay } from "../../src/relay/service.ts";

export const alice = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
export const bob = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

export const metadata = {
  name: "Test wallet",
  description: "",
  url: "https://wallet.example.com",
  icons: ["https://wallet.example.com/icon.png"],
};

/** A namespace with accounts on chains, and every method and event an app may want. */
export const approving = (
  chains: ReadonlyArray<number>,
  accounts: ReadonlyArray<string> = [alice],
  more: { readonly methods?: ReadonlyArray<string>; readonly events?: ReadonlyArray<string> } = {},
) => ({
  eip155: {
    chains: chains.map((id) => `eip155:${id}`),
    accounts: chains.flatMap((id) => accounts.map((account) => `eip155:${id}:${account}`)),
    methods: more.methods ?? [
      "personal_sign",
      "eth_sendTransaction",
      "eth_signTypedData_v4",
      "wallet_getCapabilities",
      "wallet_sendCalls",
      "wallet_switchEthereumChain",
    ],
    events: more.events ?? ["chainChanged", "accountsChanged"],
  },
});

/** A session, as the wallet has it. */
export interface Paired {
  readonly topic: string;
  readonly room: Channel.Room;
  /** What the app sent on the session's topic, in order. */
  readonly inbox: Queue.Queue<Messages.Request>;
  /** Sends a request to the app, and waits for its answer. */
  readonly ask: (method: string, params: object) => Effect.Effect<unknown, unknown>;
  /** Sends an event to the app: nobody answers one. */
  readonly event: (name: string, data: unknown, chainId?: string) => Effect.Effect<void>;
  /** The person disconnects in the wallet. */
  readonly end: Effect.Effect<void>;
  readonly answer: (
    request: Messages.Request,
    outcome: Result.Result<unknown, { readonly code?: number; readonly message: string }>,
  ) => Effect.Effect<void>;
  /** The next `wc_sessionRequest`: the method and the params, and the answer to give. */
  readonly next: Effect.Effect<Asked>;
}

export interface Asked {
  readonly method: string;
  readonly params: unknown;
  readonly chainId: string;
  readonly expiryTimestamp: unknown;
  readonly succeed: (result: unknown) => Effect.Effect<void>;
  readonly refuse: (code: number, message: string) => Effect.Effect<void>;
}

export interface Proposal {
  readonly params: { readonly [key: string]: any };
  readonly reject: (error: {
    readonly code?: number;
    readonly message: string;
  }) => Effect.Effect<void>;
  /** Approves with what a settle holds, and gives the session and what the app answers. */
  readonly approve: (settle: {
    readonly namespaces: object;
    readonly expiry?: number;
    readonly [key: string]: unknown;
  }) => Effect.Effect<
    Paired & { readonly settled: Effect.Effect<unknown, unknown> },
    never,
    Scope.Scope
  >;
  /** Approves, and never says what. */
  readonly halfway: Effect.Effect<void>;
}

/** Scans a code: gives the proposal of the app that shows it. */
export const scan = (
  relay: Relay["Service"],
  uri: string,
): Effect.Effect<Proposal, never, Scope.Scope> =>
  Effect.gen(function* () {
    const channel = yield* Channel.make(relay);
    const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const { key, topic } = Result.getOrThrow(Uri.read(uri, now));
    const pairing: Channel.Room = { topic, key };
    const proposed = yield* Deferred.make<Messages.Request>();
    yield* channel.listen(pairing, (request) => Deferred.succeed(proposed, request));
    const request = yield* Deferred.await(proposed);
    const params = Read.fields(request.params) as { readonly [key: string]: any };
    const own = yield* Keys.pair;
    const theirs = Read.text(Read.fields(params["proposer"])["publicKey"]);
    const shared = Keys.agree(own.secret, yield* Effect.sync(() => bytesOf(theirs)))!;
    const room: Channel.Room = { topic: Keys.topicOf(shared), key: shared };
    const accept = channel.answer(
      pairing,
      request,
      Result.succeed({ relay: { protocol: "irn" }, responderPublicKey: own.public }),
    );
    return {
      params,
      reject: (error) =>
        Effect.orDie(channel.answer(pairing, request, Result.fail(new Messages.Refusal(error)))),
      halfway: Effect.orDie(accept),
      approve: (settle) =>
        Effect.gen(function* () {
          const inbox = yield* Queue.unbounded<Messages.Request>();
          yield* channel.listen(room, (request) => Queue.offer(inbox, request));
          yield* accept;
          const settled = yield* channel.ask(room, "wc_sessionSettle", {
            relay: { protocol: "irn" },
            controller: { publicKey: own.public, metadata },
            expiry: now + Messages.SESSION_TTL,
            ...settle,
          });
          const answer: Paired["answer"] = (request, outcome) =>
            Effect.orDie(
              channel.answer(
                room,
                request,
                Result.mapError(outcome, (error) => new Messages.Refusal(error)),
              ),
            );
          return {
            topic: room.topic,
            room,
            inbox,
            settled,
            answer,
            ask: (method, params) => Effect.flatten(channel.ask(room, method, params)),
            event: (name, data, chainId = "eip155:1") =>
              Effect.orDie(
                channel.tell(room, "wc_sessionEvent", { event: { name, data }, chainId }),
              ),
            end: Effect.orDie(
              channel.tell(room, "wc_sessionDelete", { code: 6000, message: "User disconnected." }),
            ),
            next: Effect.gen(function* () {
              const request = yield* Queue.take(inbox);
              if (request.method !== "wc_sessionRequest") {
                return yield* Effect.die(new Error(`not a request: ${request.method}`));
              }
              const { chainId, request: asked } = Read.fields(request.params);
              const { method, params, expiryTimestamp } = Read.fields(asked);
              return {
                method: Read.text(method),
                params,
                chainId: Read.text(chainId),
                expiryTimestamp,
                succeed: (result) => answer(request, Result.succeed(result)),
                refuse: (code, message) => answer(request, Result.fail({ code, message })),
              };
            }),
          } satisfies Paired & { settled: unknown };
        }).pipe(Effect.orDie),
    } satisfies Proposal;
  }).pipe(Effect.orDie);

const bytesOf = (text: string): Uint8Array => {
  const key = keyOf(text);
  if (key === undefined) throw new Error("the app proposed no public key");
  return Uint8Array.from(text.match(/../g)!, (byte) => Number.parseInt(byte, 16));
};
