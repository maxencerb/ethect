/**
 * The official SDK's own conversation, replayed: what its wallet said is said to this app, which has
 * to take all of it, and what its app said is what this one has to say.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Result } from "effect";
import { keyOf } from "../../src/protocol/hex.ts";
import recording from "../fixtures/conversation.json" with { type: "json" };
import { mainnet, metadata, optimism, start, store } from "../harness/app.ts";
import { memory, requested, until } from "../harness/ask.ts";
import { opened, tap } from "../harness/tap.ts";
import * as TestWallet from "../harness/wallet.ts";

interface Said {
  readonly step: string;
  readonly from: string;
  readonly tag: number;
  readonly ttl: number;
  readonly prompt: boolean;
  readonly message: { readonly [key: string]: any };
}

const messages = recording.messages as ReadonlyArray<unknown> as ReadonlyArray<Said>;

const said = (step: string, from: "dapp" | "wallet", method?: string): Said =>
  messages.find(
    (one) => one.step === step && one.from === from && one.message["method"] === method,
  )!;

/** A message without what is drawn or counted anew each time. */
const shape = (message: unknown): unknown =>
  JSON.parse(
    JSON.stringify(message, (name, value: unknown) =>
      ["id", "expiryTimestamp", "publicKey", "pairingTopic"].includes(name)
        ? value === undefined
          ? undefined
          : "…"
        : value,
    ),
  );

describe("the conversation of the official SDK", () => {
  it.effect("is taken whole, and answered the same", () =>
    Effect.gen(function* () {
      const { published, relay } = tap(yield* memory);
      const service = yield* start(relay, yield* store);
      const proposed = said("connect", "dapp", "wc_sessionPropose").message["params"];
      const asked = proposed.optionalNamespaces.eip155;

      // --- the connection
      const { approval, uri } = yield* service.connect({
        chains: [mainnet, optimism],
        methods: asked.methods,
      });
      const pairingKey = keyOf(/symKey=(\w+)/.exec(uri)![1]!)!;
      const proposal = yield* TestWallet.scan(relay, uri);
      const { id: _, proposer, optionalNamespaces: __, ...rest } = proposed;
      assert.deepStrictEqual(
        shape(opened(pairingKey, published[0]!)),
        shape({
          id: 1,
          jsonrpc: "2.0",
          method: "wc_sessionPropose",
          params: {
            ...rest,
            proposer: { ...proposer, metadata },
            // this app has no use for the other three
            optionalNamespaces: {
              eip155: { ...asked, events: ["chainChanged", "accountsChanged"] },
            },
          },
        }),
      );
      assert.deepInclude(published[0], { tag: 1100, ttl: 300, prompt: true });

      const settle = said("connect", "wallet", "wc_sessionSettle").message["params"];
      const wallet = yield* proposal.approve(settle);
      const session = yield* approval;
      assert.isTrue(yield* Effect.orDie(wallet.settled));
      const last = () => {
        const outgoing = published.at(-1)!;
        return { ...outgoing, message: shape(opened(wallet.room.key, outgoing)) };
      };
      /** The last message of this app is the one of the recording, handed to the relay the same. */
      const same = ({ message, prompt, tag, ttl }: Said) =>
        assert.deepInclude(last(), { message: shape(message), prompt, tag, ttl });
      same(said("connect", "dapp"));
      assert.deepStrictEqual(session.peer, settle.controller.metadata);

      // --- what the app asks
      for (const step of [
        "personal_sign",
        "eth_sendTransaction refused",
        "wallet_getCapabilities",
        "wallet_sendCalls",
      ]) {
        const question = said(step, "dapp", "wc_sessionRequest");
        const asking = yield* Effect.forkChild(
          Effect.result(requested(session, question.message["params"].request)),
        );
        const asked = yield* wallet.next;
        if (step === "wallet_getCapabilities") {
          // the SDK wakes the phone for it, and has it wait a quarter of an hour
          const { message, tag } = question;
          assert.deepInclude(last(), { message: shape(message), tag, prompt: false, ttl: 300 });
        } else same(question);
        const { error, result } = said(step, "wallet").message;
        if (error === undefined) {
          yield* asked.succeed(result);
          assert.deepStrictEqual(yield* Fiber.join(asking), Result.succeed(result), step);
        } else {
          yield* asked.refuse(error.code, error.message);
          const failure = Result.getOrThrow(Result.flip(yield* Fiber.join(asking)));
          assert.strictEqual(failure.message, error.message);
          assert.strictEqual(failure.code, error.code === 5000 ? 4001 : error.code);
        }
      }

      // the SDK sends it, for the wallet to refuse
      const switched = said(
        "switch to a chain not approved, wallet refuses",
        "dapp",
        "wc_sessionRequest",
      ).message;
      const before = published.length;
      const stays = yield* Effect.flip(requested(session, switched["params"].request));
      assert.deepStrictEqual([stays.code, published.length], [4901, before]);

      // --- what the wallet says
      const events: Array<unknown> = [];
      for (const event of ["chainChanged", "accountsChanged", "disconnect"]) {
        session.on(event, (payload: unknown) => events.push([event, payload]));
      }
      const tell = (step: string, method: string) =>
        wallet.ask(method, said(step, "wallet", method).message["params"]);
      assert.isTrue(yield* Effect.orDie(tell("update: one more chain", "wc_sessionUpdate")));
      same(said("update: one more chain", "dapp"));
      const chains = (yield* session.get).accounts.map(({ chainId }) => chainId);
      assert.deepStrictEqual(chains, [1, 10]);

      const event = (step: string) => {
        const { event, chainId } = said(step, "wallet", "wc_sessionEvent").message["params"];
        return wallet.event(event.name, event.data, chainId);
      };
      yield* event("event chainChanged");
      yield* event("event accountsChanged");
      assert.isTrue(yield* Effect.orDie(tell("extend", "wc_sessionExtend")));
      same(said("extend", "dapp"));
      assert.strictEqual(yield* Effect.orDie(requested(session, { method: "eth_chainId" })), "0xa");
      yield* event("the dapp loses its socket while the wallet sends an event");
      assert.isTrue(yield* Effect.orDie(wallet.ask("wc_sessionPing", {})));
      // each once, and only what changed
      assert.deepStrictEqual(events, [
        ["chainChanged", "0xa"],
        ["chainChanged", "0x1"],
      ]);

      yield* Effect.forkChild(Effect.ignore(tell("delete by the wallet", "wc_sessionDelete")));
      yield* until(service, (sessions) => sessions.length === 0);
      assert.deepStrictEqual(events.slice(2, 3), [["accountsChanged", []]]);
      assert.strictEqual((yield* session.get).accounts.length, 0);
    }),
  );

  it.effect("is ended by this app as the SDK ends it", () =>
    Effect.gen(function* () {
      const { published, relay } = tap(yield* memory);
      const service = yield* start(relay, yield* store);
      const { approval, uri } = yield* service.connect({ chains: [mainnet] });
      const proposal = yield* TestWallet.scan(relay, uri);
      // the session of a wallet that says what it can do in the session itself
      const settle = said("sign-in inside the proposal", "wallet", "wc_sessionSettle").message;
      const wallet = yield* proposal.approve(settle["params"]);
      const session = yield* approval;
      const [account] = (yield* session.get).accounts;
      const count = published.length;
      const capabilities = yield* Effect.orDie(
        requested(session, {
          method: "wallet_getCapabilities",
          params: [account!.address, ["0x1"]],
        }),
      );
      assert.deepStrictEqual(capabilities, {
        "0x1": { atomic: { status: "supported" }, paymasterService: { supported: true } },
      });
      assert.strictEqual(published.length, count);

      yield* session.disconnect;
      const { message, prompt, tag, ttl } = said("delete by the dapp", "dapp", "wc_sessionDelete");
      const outgoing = published.at(-1)!;
      assert.deepInclude(
        { ...outgoing, message: shape(opened(wallet.room.key, outgoing)) },
        { message: shape(message), prompt, tag, ttl },
      );
    }),
  );
});
