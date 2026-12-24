/**
 * The app of a test, made of the protocol alone: it says on the wire exactly what a test gives it,
 * right or wrong.
 */
import { bytesToHex } from "@noble/hashes/utils.js";
import { Clock, Deferred, Effect, Queue, Result, type Scope } from "effect";
import * as Channel from "../../src/protocol/channel.ts";
import { bytes32 } from "../../src/protocol/hex.ts";
import * as Keys from "../../src/protocol/keys.ts";
import * as Messages from "../../src/protocol/messages.ts";
import * as Read from "../../src/protocol/read.ts";
import * as Uri from "../../src/protocol/uri.ts";
import type { Relay } from "../../src/relay/service.ts";
import { metadata } from "./app.ts";

/** What today's apps ask for: all of it optional. */
export const wishing = (
  chains: ReadonlyArray<number>,
  methods: ReadonlyArray<string> = ["personal_sign", "eth_sendTransaction"],
  events: ReadonlyArray<string> = ["chainChanged", "accountsChanged"],
) => ({
  requiredNamespaces: {},
  optionalNamespaces: { eip155: { chains: chains.map((id) => `eip155:${id}`), methods, events } },
});

/** A session, as the app has it. */
export interface Settled {
  readonly room: Channel.Room;
  /** What the wallet approved, as it wrote it. */
  readonly params: { readonly [key: string]: any };
  /** What the wallet sent since, in order. */
  readonly inbox: Queue.Queue<Messages.Request>;
  /** Asks the wallet, and gives what waits for its answer. */
  readonly ask: (
    method: string,
    params: unknown,
    options?: { readonly chainId?: string; readonly id?: number; readonly expiry?: number },
  ) => Effect.Effect<Effect.Effect<unknown, Messages.Refusal>>;
  /** Sends any message of the protocol, and gives what waits for its answer. */
  readonly say: (
    method: string,
    params: object,
    id?: number,
  ) => Effect.Effect<Effect.Effect<unknown, Messages.Refusal>>;
}

export interface Shown {
  readonly uri: string;
  readonly pairing: Channel.Room;
  readonly channel: Channel.Channel;
  /** What the wallet says to the proposal. */
  readonly answer: Effect.Effect<unknown, Messages.Refusal>;
  /** Follows the wallet to the session, and answers what it approved with `true`, or an error. */
  readonly settle: (
    refusal?: Messages.Refusal,
  ) => Effect.Effect<Settled, Messages.Refusal, Scope.Scope>;
}

/** Shows a code, with a proposal of any shape. */
export const show = (
  relay: Relay["Service"],
  proposal: object = wishing([1, 8453]),
  options: { readonly publicKey?: string; readonly expiry?: number } = {},
): Effect.Effect<Shown, never, Scope.Scope> =>
  Effect.gen(function* () {
    const channel = yield* Channel.make(relay);
    const own = yield* Keys.pair;
    const key = yield* Keys.random;
    const pairing: Channel.Room = { topic: Keys.topicOf(key), key };
    const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    yield* channel.listen(pairing, () => Effect.void);
    const answer = yield* channel.ask(pairing, "wc_sessionPropose", {
      relays: [{ protocol: "irn" }],
      proposer: { publicKey: options.publicKey ?? own.public, metadata },
      ...proposal,
    });
    const answered = yield* Deferred.make<unknown, Messages.Refusal>();
    yield* Effect.forkScoped(Deferred.into(answer, answered));
    const expiry = options.expiry ?? now + 300;
    return {
      uri: Uri.write({ topic: pairing.topic, key, expiry }),
      pairing,
      channel,
      answer: Deferred.await(answered),
      settle: (refusal) =>
        Effect.gen(function* () {
          const { responderPublicKey } = Read.fields(yield* Deferred.await(answered));
          const theirs = bytes32(Read.text(responderPublicKey))!;
          const shared = Keys.agree(own.secret, theirs)!;
          const room: Channel.Room = { topic: Keys.topicOf(shared), key: shared };
          const inbox = yield* Queue.unbounded<Messages.Request>();
          const settling = yield* Deferred.make<Messages.Request>();
          yield* channel.listen(room, (request) =>
            request.method === "wc_sessionSettle"
              ? Deferred.succeed(settling, request)
              : Queue.offer(inbox, request),
          );
          const request = yield* Deferred.await(settling);
          const outcome = refusal === undefined ? Result.succeed(true) : Result.fail(refusal);
          yield* channel.answer(room, request, outcome);
          const say: Settled["say"] = (method, params, id) =>
            Effect.orDie(channel.ask(room, method, params, id === undefined ? {} : { id }));
          return {
            room,
            params: Read.fields(request.params),
            inbox,
            say,
            ask: (method, params, options = {}) =>
              Effect.flatMap(Clock.currentTimeMillis, (now) => {
                const { chainId = "eip155:1" } = options;
                const expiryTimestamp = options.expiry ?? Math.floor(now / 1000) + 900;
                const request = { method, params, expiryTimestamp };
                return say("wc_sessionRequest", { chainId, request }, options.id);
              }),
          } satisfies Settled;
        }).pipe(Effect.catchTag("RelayError", Effect.die)),
    } satisfies Shown;
  }).pipe(Effect.orDie);

/** Text as the hex a message is signed as. */
export const hexOf = (text: string) => `0x${bytesToHex(new TextEncoder().encode(text))}`;
