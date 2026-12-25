import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { Connection, Signer, SignOnly, Wallets } from "../../src/index.ts";
import { alice, asked, gives, node, wallet as scripted, wire } from "../signer/wallet/scripted.ts";
import { listed, turn, until } from "./app.ts";

const signature = `0x${"5a".repeat(65)}`;

/** A wallet that gives alice, on chain 1, and signs what it is asked. */
const willing = () =>
  scripted({
    eth_accounts: gives([wire.alice]),
    eth_requestAccounts: gives([wire.alice]),
    eth_chainId: gives("0x1"),
    personal_sign: gives(signature),
  });

/** A page of a browser, for as long as the scope: its `document`, with what it was given to keep. */
const browser = Effect.acquireRelease(
  Effect.sync(() => {
    const written: Array<string> = [];
    const document = {
      get cookie() {
        return written.at(-1)?.split(";")[0] ?? "";
      },
      set cookie(text: string) {
        written.push(text);
      },
    };
    Object.assign(globalThis, { document });
    return written;
  }),
  () => Effect.sync(() => void Reflect.deleteProperty(globalThis, "document")),
);

/** The code of a page: a click on the first wallet of the list, then a signature. */
const onPick = Effect.gen(function* () {
  const [wallet] = yield* Wallets.get;
  if (wallet !== undefined) yield* Connection.connect(wallet);
  return yield* Signer.signMessage("Hello");
});

describe("Connection.page", () => {
  it.effect("lists the wallets, connects the one the user picks, and signs with it", () =>
    Effect.gen(function* () {
      const provider = willing();
      const wallets = Wallets.of([listed("one", provider)]);
      const signed = yield* Effect.provide(onPick, Connection.page({ wallets, remember: false }));
      assert.strictEqual(signed, signature);
      assert.include(asked(provider), "eth_requestAccounts");
      assert.include(asked(provider), "personal_sign");
    }),
  );

  it.effect("finds the wallet again at the next visit, with no prompt", () =>
    Effect.gen(function* () {
      const written = yield* browser;
      yield* Effect.provide(
        Effect.andThen(onPick, turn),
        Connection.page({ wallets: Wallets.of([listed("one", willing())]) }),
      );
      const connected = {
        _tag: "Connected",
        wallet: "one",
        accounts: [alice],
        chainId: 1,
      } as const;
      // the cookie of `remembered`, for a year
      assert.strictEqual(written.at(-1), Connection.toCookie(connected));

      const again = willing();
      yield* Effect.provide(
        until("Connected"),
        Connection.page({ wallets: Wallets.of([listed("one", again)]) }),
      );
      assert.deepStrictEqual(asked(again), ["eth_accounts", "eth_chainId"]);
    }),
  );

  it.effect("keeps nothing and asks nothing with `remember: false`, the host included", () =>
    Effect.gen(function* () {
      const written = yield* browser;
      const known = Connection.toCookie({
        _tag: "Connected",
        wallet: "one",
        accounts: [alice],
        chainId: 1,
      });
      written.push(known);
      const provider = willing();
      const wallets = Wallets.of([{ ...listed("one", provider), host: true }]);
      const state = yield* Effect.andThen(turn, Connection.get).pipe(
        Effect.provide(Connection.page({ wallets, remember: false })),
      );
      assert.deepStrictEqual(state, { _tag: "Disconnected" });
      assert.deepStrictEqual(asked(provider), []);
      assert.deepStrictEqual(written, [known]);
    }),
  );

  it.effect("gives its options to the cookie, to the reconnection and to the signer", () =>
    Effect.gen(function* () {
      const cookie = { name: "wallet", maxAge: "7 days" } as const;
      const written = yield* browser;
      const known = { _tag: "Connected", wallet: "one", accounts: [alice], chainId: 1 } as const;
      written.push(Connection.toCookie(known, cookie));
      const silent = scripted({ eth_accounts: () => Effect.never, eth_chainId: gives("0x1") });
      const opening = yield* Effect.forkChild(
        until("Disconnected").pipe(
          Effect.provide(
            Connection.page({
              wallets: Wallets.of([listed("one", silent)]),
              remember: cookie,
              reconnectTimeout: "5 seconds",
            }),
          ),
        ),
      );
      yield* turn;
      yield* TestClock.adjust("4 seconds");
      assert.isUndefined(opening.pollUnsafe());
      yield* TestClock.adjust("1 second");
      yield* Fiber.join(opening);

      const typed = {
        domain: { chainId: 10 },
        types: { Mail: [{ name: "contents", type: "string" }] },
        primaryType: "Mail",
        message: { contents: "Hello" },
      };
      const refused = yield* Effect.gen(function* () {
        const [wallet] = yield* Wallets.get;
        yield* Connection.connect(wallet!);
        return yield* Effect.flip(
          Effect.catchTag(Signer.signTypedData(typed), "SignerRejected", Effect.die),
        );
      }).pipe(
        Effect.provide(
          Connection.page({
            wallets: Wallets.of([listed("one", willing())]),
            remember: false,
            onWrongChain: "fail",
          }),
        ),
        node(),
      );
      assert.strictEqual(refused.reason?._tag, "ChainMismatch");
    }),
  );

  it("gives every service of a wallet, and needs what its wallets need", () => {
    type Page = Signer.Signer | Signer.Sender | Connection.Connection | Wallets.Wallets;
    expectTypeOf(Connection.page({ wallets: Wallets.browser })).toEqualTypeOf<Layer.Layer<Page>>();
    const needy = Wallets.browser as Layer.Layer<Wallets.Wallets, Signer.Error, "a service">;
    expectTypeOf(Connection.page({ wallets: needy })).toEqualTypeOf<
      Layer.Layer<Page, Signer.Error, "a service">
    >();
    // @ts-expect-error a page says which wallets it lists
    void (() => Connection.page({ remember: false }));
  });
});

describe("SignOnly.page", () => {
  it.effect("connects the wallet the user picks, signs with it, and finds it again", () =>
    Effect.gen(function* () {
      yield* browser;
      const provider = willing();
      const signed = yield* Effect.provide(
        Effect.tap(onPick, turn),
        SignOnly.page({ wallets: Wallets.of([listed("one", provider)]) }),
      );
      assert.strictEqual(signed, signature);
      const again = willing();
      yield* Effect.provide(
        until("Connected"),
        SignOnly.page({ wallets: Wallets.of([listed("one", again)]) }),
      );
      assert.deepStrictEqual(asked(again), ["eth_accounts", "eth_chainId"]);
    }),
  );

  it.effect("keeps nothing with `remember: false`, and moves no wallet with `fail`", () =>
    Effect.gen(function* () {
      const written = yield* browser;
      const wallets = Wallets.of([listed("one", willing())]);
      const refused = yield* Effect.gen(function* () {
        const [wallet] = yield* Wallets.get;
        yield* Connection.connect(wallet!);
        return yield* Effect.flip(
          Signer.signTypedData({
            domain: { chainId: 10 },
            types: { Mail: [{ name: "contents", type: "string" }] },
            primaryType: "Mail",
            message: { contents: "Hello" },
          }),
        );
      }).pipe(Effect.provide(SignOnly.page({ wallets, remember: false, onWrongChain: "fail" })));
      assert.strictEqual(refused._tag === "SignerError" && refused.reason._tag, "ChainMismatch");
      assert.deepStrictEqual(written, []);
    }),
  );

  it("gives no service that sends", () => {
    expectTypeOf(SignOnly.page({ wallets: Wallets.browser })).toEqualTypeOf<
      Layer.Layer<Signer.Signer | Connection.Connection | Wallets.Wallets>
    >();
  });
});
