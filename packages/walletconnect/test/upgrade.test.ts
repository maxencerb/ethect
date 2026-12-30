import { readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Result, Stream } from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import type { Wallet } from "../src/wallet.ts";
import * as Channel from "../src/protocol/channel.ts";
import { keyOf } from "../src/protocol/hex.ts";
import type { Relay } from "../src/relay.ts";
import * as App from "./harness/app.ts";
import { memory, requested } from "./harness/ask.ts";
import { settled } from "./harness/clock.ts";
import * as Phone from "./harness/phone.ts";

// A site or a wallet is updated while its users have what the release before kept. The published alpha.4
// wrote these. One session that is not read any more, and somebody connects again: all of them do.

type Records = Record<string, { readonly topic: string; readonly key: string }>;
const stored: { readonly wallet: Records; readonly app: Records } = JSON.parse(
  readFileSync(new URL("./fixtures/storedByAlpha4.json", import.meta.url), "utf8"),
);

/** A store with these records, each as JSON, and the topic and the key of the session in it. */
const filled = Effect.fnUntraced(function* (records: Records) {
  const store: KeyValueStore = yield* App.store;
  for (const [key, record] of Object.entries(records))
    yield* store.set(key, JSON.stringify(record));
  const [, { key, topic }] = Object.entries(records).find(([name]) => name.includes("/session/"))!;
  return { store, room: { topic, key: keyOf(key)! } };
});

/** The other side of the session: it answers `answer` to all that it is asked. */
const other = Effect.fnUntraced(function* (
  relay: Relay.Relay["Service"],
  room: Channel.Room,
  answer: string,
) {
  const channel = yield* Channel.make(relay);
  yield* channel.listen(room, (request) =>
    Effect.orDie(channel.answer(room, request, Result.succeed(answer))),
  );
  return channel;
});

describe("what alpha.4 stored", () => {
  it.effect("a wallet has its session, and asks once more only for what it did not do", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const { room, store } = yield* filled(stored.wallet);
      const wallet = yield* Phone.open(relay, store);
      const [session] = yield* wallet.sessions;
      const { accounts } = yield* session!.get;
      assert.deepStrictEqual(accounts, [
        { address: Phone.alice, chainId: 1 },
        { address: Phone.alice, chainId: 8453 },
      ]);

      const asked: Array<Wallet.Request> = [];
      yield* Effect.forkChild(
        Stream.runForEach(wallet.requests, (request) => Effect.sync(() => asked.push(request))),
      );
      yield* settled;
      // the first one, of 1 wei, was paid
      assert.deepStrictEqual(
        asked.map(({ params }) => params),
        [[{ to: Phone.bob, value: "0x2" }]],
      );
      const batch = yield* wallet.batches.get(session!, "1");
      assert.deepInclude(batch?.pending, { hashes: [`0x${"11".repeat(32)}`], nonces: [4] });

      const app = yield* other(relay, room, "0x");
      const signing = yield* Effect.forkChild(
        yield* app.ask(room, "wc_sessionRequest", {
          chainId: "eip155:1",
          request: { method: "personal_sign", params: ["0x00", Phone.alice] },
        }),
      );
      yield* settled;
      yield* asked[1]!.answerWith(Effect.succeed("0x12"));
      assert.strictEqual(yield* Fiber.join(signing), "0x12");
    }),
  );

  it.effect("an app has its session, and its wallet hears what it asks", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      const { room, store } = yield* filled(stored.app);
      const app = yield* App.start(relay, store);
      const [session] = yield* app.sessions;
      assert.strictEqual(session!.peer.name, "Test wallet");
      yield* other(relay, room, "0x12");
      const signed = requested(session!, {
        method: "personal_sign",
        params: ["0x00", Phone.alice],
      });
      assert.strictEqual(yield* signed, "0x12");
    }),
  );
});
