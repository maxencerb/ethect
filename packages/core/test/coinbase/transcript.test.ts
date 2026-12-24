import { assert, describe, it, vi } from "@effect/vitest";
import { Context, Effect, Layer, Redacted, Result } from "effect";
import { base, mainnet } from "../../src/chains.ts";
import { CoinbaseWallet, Popup } from "../../src/coinbase.ts";
import * as Sealing from "../../src/coinbase/sealing.ts";
import * as Http from "../ens/fakeHttp.ts";
import { wire } from "../signer/wallet/scripted.ts";
import { ask, options, store, wallet } from "./app.ts";
import { type Entry, entries, keys } from "./transcript.ts";

const own = (of: (typeof keys)["page"]): Sealing.Keys => ({
  private: Redacted.make(of.private),
  public: of.public,
});

/** What a request of the page is, without what is new in each: ids, keys, times, sealed bytes. */
const shape = ({ data, id, requestId, sender, timestamp, ...message }: any) => ({
  ...message,
  ...(data === undefined
    ? {
        id: typeof id,
        sender: sender.slice(0, 54), // the head of every P-256 key: what follows is the point
        timestamp: timestamp instanceof Date,
        correlationId: undefined, // the SDK leaves it out of some, for its telemetry
        content:
          "encrypted" in message.content
            ? { iv: message.content.encrypted.iv.length, cipherText: true }
            : message.content,
      }
    : { requestId: typeof requestId, data }),
});

/** A popup that answers with what was recorded, in the order it was. */
const replayed = () => {
  const posted: Array<unknown> = [];
  const opened: Array<URL> = [];
  const left = entries.filter(({ open, page, popup }) => open ?? page ?? popup);
  const popup = Popup.Popup.of({
    available: true,
    open: (url, receive) =>
      Effect.sync(() => {
        opened.push(url);
        assert.isDefined(left.shift()?.open, "a popup was recorded here");
        let closed = false;
        /** Says all the popup said until the page spoke again. */
        const speak = (id?: string) => {
          while (left[0]?.popup !== undefined) {
            const { popup } = left.shift()!;
            const message = popup.requestId === undefined ? popup : { ...popup, requestId: id };
            queueMicrotask(() => receive(message));
            if (popup.event === "PopupUnload") closed = true;
          }
        };
        speak();
        return {
          post: (message) =>
            Effect.sync(() => {
              posted.push(message);
              assert.isDefined(left.shift()?.page, "the page spoke here");
              speak((message as { readonly id?: string }).id);
            }),
          focus: Effect.void,
          closed: Effect.sync(() => closed),
        };
      }),
  });
  return { layer: Layer.succeed(Popup.Popup)(popup), posted, opened, left };
};

const recorded = <K extends keyof Entry>(key: K): ReadonlyArray<NonNullable<Entry[K]>> =>
  entries.flatMap((entry) => (entry[key] === undefined ? [] : [entry[key]]));

describe("the SDK of Coinbase, recorded", () => {
  it.live("a page of ours says what a page of the SDK says, and reads the same answers", () =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => vi.stubGlobal("location", new URL("https://example.com/swap?a=b#c"))),
        () => Effect.sync(() => vi.unstubAllGlobals()),
      );
      const popup = replayed();
      const nodes = Http.make(({ body }) =>
        Http.json({
          jsonrpc: "2.0",
          id: (body as { readonly id: unknown }).id,
          result: { version: "2.0.0", id: "0xba7c", chainId: "0x2105", atomic: true, status: 100 },
        }),
      );
      const kept = store();
      // The keys the SDK had: what was sealed for it opens for this page.
      kept.values.set(
        "coinbase/keys.coinbase.com",
        JSON.stringify({
          keys: keys.page,
          accounts: [],
          chain: base.id,
          chains: [],
          capabilities: {},
        }),
      );
      const { provider } = Context.get(
        yield* Layer.build(
          CoinbaseWallet.onPopup(options).pipe(
            Layer.provide([popup.layer, nodes.layer, kept.layer]),
          ),
        ),
        CoinbaseWallet.CoinbaseWallet,
      );
      const events: Array<unknown> = [];
      for (const event of ["accountsChanged", "chainChanged"]) {
        provider.on(event, (payload) => events.push([event, payload]));
      }

      // Each request, and what the app gets.
      const answers = recorded("answered");
      for (const [index, request] of recorded("app").entries()) {
        const got = yield* Effect.result(ask(provider)(request.method, request.params));
        const expected = answers[index]!;
        const about = `${index}: ${request.method}`;
        if ("value" in expected) {
          assert.deepStrictEqual(Result.getOrThrow(got), expected.value, about);
        } else {
          assert.strictEqual(Result.isFailure(got) && got.failure.code, expected.error.code, about);
        }
      }
      assert.deepStrictEqual(popup.left, []);

      // Each message, field by field: but for the name of the SDK, and what the page says of itself.
      const expected = recorded("page").map((page) =>
        page.data === undefined
          ? shape(page)
          : shape({
              ...page,
              data: {
                ...page.data,
                sdkName: "ethect",
                preference: {}, // the SDK was told to send no telemetry
                location: "https://example.com/swap", // the SDK sends the query and the fragment
              },
            }),
      );
      assert.deepStrictEqual(popup.posted.map(shape), expected);

      // What was sealed: the same request, on the same chain.
      const secret = yield* Sealing.secret(own(keys.wallet), keys.page.public);
      const sealed = yield* Effect.forEach(
        (popup.posted as Array<any>).filter((message) => message.content?.encrypted),
        (message) => Sealing.open(secret, message.content.encrypted),
      );
      assert.deepStrictEqual(
        sealed,
        entries.flatMap(({ page, sealed }) => (page && sealed ? [sealed] : [])),
      );

      // The windows, and the node.
      const [first] = recorded("open");
      const theirs = new URL(first!.url);
      theirs.searchParams.delete("coop"); // the policy of the page, which the popup does not read
      theirs.searchParams.set("sdkName", "ethect");
      assert.strictEqual(String(popup.opened[0]), String(theirs));
      assert.strictEqual(popup.opened.length, recorded("open").length);
      const [node] = recorded("node");
      assert.strictEqual(nodes.requests[0]?.url, node!.url);
      const { id: _id, ...body } = (nodes.requests[0]?.body ?? {}) as Record<string, unknown>;
      const { id: _theirs, ...asked } = node!.body;
      assert.deepStrictEqual(body, asked);

      // The SDK says again that the chain is the one it was: this page says what changed.
      assert.deepStrictEqual(events, [
        [
          "accountsChanged",
          recorded("answered").flatMap((got) => ("value" in got ? [got.value] : []))[0],
        ],
        ["chainChanged", "0x1"],
        ["accountsChanged", []],
      ]);
    }),
  );

  it.live("what either side sealed opens with the keys of the other", () =>
    Effect.gen(function* () {
      const page = yield* Sealing.secret(own(keys.page), keys.wallet.public);
      const popup = yield* Sealing.secret(own(keys.wallet), keys.page.public);
      let opened = 0;
      for (const entry of entries) {
        if (entry.sealed === undefined) continue;
        const { encrypted } = (entry.page ?? entry.popup).content;
        assert.deepStrictEqual(yield* Sealing.open(page, encrypted), entry.sealed);
        assert.deepStrictEqual(yield* Sealing.open(popup, encrypted), entry.sealed);
        opened++;
      }
      assert.isAbove(opened, 10);
    }),
  );

  it.live("TestCoinbase answers the messages of the SDK", () =>
    Effect.gen(function* () {
      const coinbase = yield* wallet();
      const popup = Context.get(yield* Layer.build(coinbase.layer), Popup.Popup);
      const [introduction, handshake, connect] = entries.filter(({ page }) => page !== undefined);
      const told: Array<any> = [];
      const heard = (count: number) =>
        Effect.promise(async () => {
          while (told.length < count) await new Promise((done) => setTimeout(done, 1));
          return told[count - 1];
        });
      const window = yield* popup.open(new URL("https://keys.coinbase.com/connect"), (message) =>
        told.push(message),
      );
      const loaded = yield* heard(1);
      assert.strictEqual(loaded.event, "PopupLoaded");
      yield* window.post({ ...introduction!.page, requestId: loaded.id });
      yield* window.post(handshake!.page);
      const shaken = yield* heard(2);
      assert.strictEqual(shaken.requestId, handshake!.page.id);
      // Its keys are its own: the recorded request is sealed again for them.
      const secret = yield* Sealing.secret(own(keys.page), shaken.sender);
      const { result } = (yield* Sealing.open(secret, shaken.content.encrypted)) as any;
      assert.deepStrictEqual(result, { value: null });
      const encrypted = yield* Sealing.seal(secret, connect!.sealed);
      yield* window.post({ ...connect!.page, content: { encrypted } });
      const answer = yield* heard(3);
      assert.strictEqual(answer.requestId, connect!.page.id);
      const said = (yield* Sealing.open(secret, answer.content.encrypted)) as any;
      assert.deepStrictEqual(said.result.value.accounts[0].address, wire.alice);
      assert.deepStrictEqual(Object.keys(said.data.chains), [String(mainnet.id), String(base.id)]);
      assert.deepStrictEqual(yield* heard(4), { event: "PopupUnload" });
    }),
  );
});
