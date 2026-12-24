import { assert, describe, it } from "@effect/vitest";
import { Clock, DateTime, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { Address, Connection, Signer, type Wallets } from "../../src/index.ts";
import { Siwe } from "../../src/siwe.ts";
import { TestWallet } from "../../src/testing.ts";
import {
  alice,
  asked,
  bob,
  gives,
  node,
  paramsOf,
  refuses,
  tagged,
  wallet as scripted,
  wire,
} from "../signer/wallet/scripted.ts";
import { app, interrupted, listed, turn, user, watched } from "../wallets/app.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);

const fields = {
  domain: "app.example.com",
  uri: "https://app.example.com",
  chainId: 10,
  nonce: "32891756",
  issuedAt: at("2026-01-31T12:00:00Z"),
};
/** What the wallet signs for an account. */
const textFor = (address: Address.Address, more: Partial<Siwe.Fields> = {}) =>
  Effect.map(Siwe.make({ ...fields, address, ...more }), ({ text }) => text);

const [ofConnect, ofPersonalSign] = ["0xaa", "0xbb"];

/** What a wallet with ERC-7846 answers `wallet_connect` with. */
const signsAs = (address: string, message: string) =>
  gives({
    accounts: [
      { address, capabilities: { signInWithEthereum: { message, signature: ofConnect } } },
    ],
  });

/** A wallet with alice, on mainnet, whose `wallet_connect` answers as the test says. */
const walletWith = (connect: ReturnType<typeof gives>) =>
  scripted({
    wallet_connect: connect,
    eth_requestAccounts: gives([wire.alice]),
    eth_accounts: gives([wire.alice]),
    eth_chainId: gives("0x1"),
    personal_sign: gives(ofPersonalSign),
  });

const IN_ONE = ["wallet_connect", "eth_requestAccounts", "eth_chainId"];

describe("Siwe.connect", () => {
  it.effect("connects and signs in with one prompt, on a wallet with ERC-7846", () =>
    Effect.gen(function* () {
      const message = yield* textFor(alice);
      const provider = walletWith(signsAs(wire.alice, message));
      const states = yield* watched;
      const signed = yield* Siwe.connect(listed("one.wallet", provider), fields);
      yield* turn;
      assert.deepStrictEqual(signed, { message, signature: ofConnect });
      const connected = {
        status: "connected",
        wallet: "one.wallet",
        accounts: [alice],
        chainId: 1,
      };
      assert.deepStrictEqual<ReadonlyArray<unknown>>(states, [
        { status: "disconnected" },
        { status: "connecting", wallet: "one.wallet" },
        connected,
      ]);
      assert.deepStrictEqual(asked(provider), IN_ONE);
      assert.deepStrictEqual(paramsOf(provider, "wallet_connect"), [
        [
          {
            version: "1",
            capabilities: {
              signInWithEthereum: {
                version: "1",
                nonce: "32891756",
                chainId: "0xa",
                domain: "app.example.com",
                uri: "https://app.example.com",
                issuedAt: "2026-01-31T12:00:00.000Z",
              },
            },
          },
        ],
      ]);
    }).pipe(app(), node()),
  );

  it.effect("asks for every field it is given", () =>
    Effect.gen(function* () {
      const provider = walletWith(refuses(4001));
      const more = {
        scheme: "https",
        statement: "Welcome.",
        requestId: "login-42",
        resources: ["https://app.example.com/tos"],
      };
      const times = {
        expirationTime: at("2026-01-31T12:10:00Z"),
        notBefore: at("2026-01-31T11:59:00Z"),
      };
      const wallet = listed("one.wallet", provider);
      yield* Effect.flip(Siwe.connect(wallet, { ...fields, ...more, ...times }));
      const [params] = paramsOf(provider, "wallet_connect") as ReadonlyArray<any>;
      assert.deepInclude(params[0].capabilities.signInWithEthereum, {
        ...more,
        expirationTime: "2026-01-31T12:10:00.000Z",
        notBefore: "2026-01-31T11:59:00.000Z",
      });
    }).pipe(app(), node()),
  );

  it.effect("asks for a signature once connected, on a wallet that gave none it can use", () =>
    Effect.gen(function* () {
      const message = yield* textFor(alice);
      const answers = {
        "has no such method": refuses(4200),
        "says it as an unknown method of JSON-RPC": refuses(-32601),
        "fails in its own way": refuses(-32603),
        "has no such capability": gives({ accounts: [{ address: wire.alice }] }),
        "gives no account": gives({ accounts: [] }),
        "answers something else": gives("yes"),
        "says the capability failed": gives({
          accounts: [{ address: wire.alice, capabilities: { signInWithEthereum: { code: 4001 } } }],
        }),
        "signed for another account": signsAs(wire.bob, yield* textFor(bob)),
        "signed for another nonce": signsAs(
          wire.alice,
          yield* textFor(alice, { nonce: "another0nonce" }),
        ),
        "signed for another domain": signsAs(
          wire.alice,
          yield* textFor(alice, { domain: "evil.example" }),
        ),
        "signed another text": signsAs(wire.alice, "Sign in to Example"),
      };
      for (const [name, answer] of Object.entries(answers)) {
        const provider = walletWith(answer);
        const signed = yield* Siwe.connect(listed("two.wallet", provider), fields);
        assert.deepStrictEqual(signed, { message, signature: ofPersonalSign }, name);
        assert.deepStrictEqual(
          asked(provider).filter((method) => method !== "eth_accounts"),
          [...IN_ONE, "personal_sign"],
          name,
        );
      }
    }).pipe(app(), node()),
  );

  it.effect("asks again when a field that was sent is another one in what the wallet signed", () =>
    Effect.gen(function* () {
      const sent = {
        ...fields,
        statement: "Sign in to Example.",
        expirationTime: at("2026-01-31T12:10:00Z"),
        notBefore: at("2026-01-31T11:59:00Z"),
        requestId: "login-42",
        resources: ["https://app.example.com/tos"],
        scheme: "https",
      };
      const others: ReadonlyArray<Partial<Siwe.Fields>> = [
        { uri: "https://app.example.com/other" },
        { chainId: 1 },
        { scheme: undefined },
        { statement: "I give you everything." },
        { statement: undefined },
        { issuedAt: at("2026-01-31T12:00:01Z") },
        { expirationTime: undefined },
        { expirationTime: at("2126-01-31T12:10:00Z") },
        { notBefore: undefined },
        { requestId: "another" },
        { resources: undefined },
        { resources: [...sent.resources, "urn:recap:e30"] },
      ];
      const message = yield* textFor(alice, sent);
      for (const other of others) {
        const provider = walletWith(
          signsAs(wire.alice, yield* textFor(alice, { ...sent, ...other })),
        );
        const signed = yield* Siwe.connect(listed("other.wallet", provider), sent);
        assert.deepStrictEqual(
          signed,
          { message, signature: ofPersonalSign },
          JSON.stringify(other),
        );
      }
      // The same moments, written as another program writes them.
      const rewritten = message.replaceAll(".000Z", "Z");
      const provider = walletWith(signsAs(wire.alice, rewritten));
      const signed = yield* Siwe.connect(listed("same.wallet", provider), sent);
      assert.deepStrictEqual(signed, { message: rewritten, signature: ofConnect });
    }).pipe(app(), node()),
  );

  it.effect("leaves it to the wallet to say when, unless the app said it", () =>
    Effect.gen(function* () {
      const { issuedAt: _, ...untimed } = fields;
      const message = yield* textFor(alice, { issuedAt: at("2026-01-31T12:00:07Z") });
      const provider = walletWith(signsAs(wire.alice, message));
      const signed = yield* Siwe.connect(listed("one.wallet", provider), untimed);
      assert.deepStrictEqual(signed, { message, signature: ofConnect });

      // The second prompt is for the message of the first, minutes later.
      yield* TestClock.setTime(Date.parse("2026-01-31T12:00:00Z"));
      const clock = yield* Clock.Clock; // the wallet runs outside of the test
      const slow = walletWith((params) =>
        TestClock.setTime(Date.parse("2026-01-31T12:03:00Z")).pipe(
          Effect.provideService(Clock.Clock, clock),
          Effect.andThen(refuses(4200)(params)),
        ),
      );
      const second = yield* Siwe.connect(listed("slow.wallet", slow), untimed);
      assert.strictEqual(second.message, yield* textFor(alice));
    }).pipe(app(), node()),
  );

  it.effect("takes the signature beside a capability of any form, and none it cannot use", () =>
    Effect.gen(function* () {
      const message = yield* textFor(alice);
      const signs = (signature: string, more = {}) =>
        gives({
          accounts: [
            {
              address: wire.alice,
              capabilities: { signInWithEthereum: { message, signature }, ...more },
            },
          ],
        });
      const beside = walletWith(signs(ofConnect!, { beta: true }));
      assert.deepStrictEqual(yield* Siwe.connect(listed("beta.wallet", beside), fields), {
        message,
        signature: ofConnect,
      });
      for (const unusable of ["0x", "0xabc", `0x${"ab".repeat(32_769)}`]) {
        const provider = walletWith(signs(unusable));
        const signed = yield* Siwe.connect(listed("odd.wallet", provider), fields);
        assert.strictEqual(signed.signature, ofPersonalSign, unusable.slice(0, 10));
      }
    }).pipe(app(), node()),
  );

  it.effect("stops at a user who says no, whichever prompt it is", () =>
    Effect.gen(function* () {
      const first = walletWith(refuses(4001));
      const error = yield* Effect.flip(Siwe.connect(listed("one.wallet", first), fields));
      assert.strictEqual(tagged(error), "SignerRejected");
      assert.strictEqual(error.message, "The user refused to connect");
      assert.deepStrictEqual(asked(first), ["wallet_connect"]);
      assert.deepStrictEqual(yield* Connection.get, { status: "disconnected" });

      // connected with the first prompt, and not signed in with the second
      const asking = user("personal_sign");
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        chains: [1],
        approve: asking.approve,
      });
      const refused = yield* Effect.flip(Siwe.connect(wallet.wallet, fields));
      assert.strictEqual(tagged(refused), "SignerRejected");
      assert.deepStrictEqual(asking.prompts, ["eth_requestAccounts", "personal_sign"]);
      assert.strictEqual((yield* Connection.get).status, "connected");
    }).pipe(app(), node()),
  );

  it.effect("opens no prompt for fields that make no message", () =>
    Effect.gen(function* () {
      const provider = walletWith(refuses(4001));
      const wrong = { ...fields, statement: "Two\nlines" };
      const error = yield* Effect.flip(Siwe.connect(listed("one.wallet", provider), wrong));
      assert.strictEqual(error._tag, "SiweMalformed");
      assert.deepStrictEqual(asked(provider), []);
    }).pipe(app(), node()),
  );

  it.effect("is given up with the connection: the state is as before", () =>
    Effect.gen(function* () {
      const provider = walletWith(() => Effect.never);
      const connecting = yield* Effect.forkChild(
        Siwe.connect(listed("silent.wallet", provider), fields),
      );
      yield* turn;
      assert.strictEqual((yield* Connection.get).status, "connecting");
      yield* Connection.disconnect;
      yield* turn;
      assert.isTrue(interrupted(connecting));
      yield* Fiber.interrupt(connecting);
      assert.deepStrictEqual(yield* Connection.get, { status: "disconnected" });
    }).pipe(app(), node()),
  );

  it.effect("fails as the wallet does when it gives no provider", () =>
    Effect.gen(function* () {
      const closed: Wallets.Wallet = {
        id: "closed.wallet",
        name: "Closed",
        provider: Effect.fail(
          new Signer.Error({ reason: "Unknown", message: "The SDK did not load" }),
        ),
      };
      const error = yield* Effect.flip(Siwe.connect(closed, fields));
      assert.strictEqual(error.message, "The SDK did not load");
    }).pipe(app(), node()),
  );
});

describe("Siwe.signIn, with the connected wallet", () => {
  it.effect("asks for the account the wallet shows, with personal_sign", () =>
    Effect.gen(function* () {
      const provider = walletWith(refuses(4200));
      yield* Connection.connect(listed("two.wallet", provider));
      const signed = yield* Siwe.signIn(fields).pipe(
        Effect.provide(Signer.connected().pipe(Layer.orDie)),
      );
      assert.deepStrictEqual(signed, { message: yield* textFor(alice), signature: ofPersonalSign });
      const [params] = paramsOf(provider, "personal_sign") as ReadonlyArray<ReadonlyArray<string>>;
      assert.strictEqual(Buffer.from(params![0]!.slice(2), "hex").toString(), signed.message);
      assert.strictEqual(params![1], wire.alice);
    }).pipe(app(), node()),
  );
});
