import { assert, describe, it } from "@effect/vitest";
import { Clock, DateTime, Deferred, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { Address, Connection, Signer, Wallets } from "../../src/index.ts";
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
        _tag: "Connected",
        wallet: "one.wallet",
        accounts: [alice],
        chainId: 1,
      };
      assert.deepStrictEqual<ReadonlyArray<unknown>>(states, [
        { _tag: "Disconnected" },
        { _tag: "Connecting", wallet: "one.wallet" },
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

  it.effect("takes the empty line of a statement for none, and an empty statement as asked", () =>
    Effect.gen(function* () {
      const message = yield* textFor(alice, { statement: "" });
      const provider = walletWith(signsAs(wire.alice, message));
      const signed = yield* Siwe.connect(listed("one.wallet", provider), fields);
      assert.deepStrictEqual(signed, { message, signature: ofConnect });

      // a server may expect the statement "": a message with none is not what was asked
      const without = walletWith(signsAs(wire.alice, yield* textFor(alice)));
      const asEmpty = { ...fields, statement: "" };
      assert.deepStrictEqual(yield* Siwe.connect(listed("two.wallet", without), asEmpty), {
        message,
        signature: ofPersonalSign,
      });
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
      assert.deepStrictEqual(yield* Connection.get, { _tag: "Disconnected" });

      // connected with the first prompt, and not signed in with the second
      const asking = user("personal_sign");
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        chains: [1],
        approve: asking.approve,
        permitted: false,
      });
      const refused = yield* Effect.flip(Siwe.connect(wallet.wallet, fields));
      assert.strictEqual(tagged(refused), "SignerRejected");
      assert.deepStrictEqual(asking.prompts, ["eth_requestAccounts", "personal_sign"]);
      assert.strictEqual((yield* Connection.get)._tag, "Connected");
    }).pipe(app(), node()),
  );

  it.effect("opens no prompt for fields that make no message", () =>
    Effect.gen(function* () {
      const provider = walletWith(refuses(4001));
      const wrong = [
        { ...fields, statement: "Two\nlines" },
        // the server refused to give one, and the page did not look
        { ...fields, nonce: JSON.parse("{}").nonce },
      ];
      for (const given of wrong) {
        const error = yield* Effect.flip(Siwe.connect(listed("one.wallet", provider), given));
        assert.strictEqual(error._tag, "SiweMalformed");
      }
      assert.deepStrictEqual(asked(provider), []);
    }).pipe(app(), node()),
  );

  it.effect(
    "is given up with the connection: its wallet is left, as any that was being asked",
    () =>
      Effect.gen(function* () {
        const provider = walletWith(() => Effect.never);
        const connecting = yield* Effect.forkChild(
          Siwe.connect(listed("silent.wallet", provider), fields),
        );
        yield* turn;
        assert.strictEqual((yield* Connection.get)._tag, "Connecting");
        yield* Connection.disconnect;
        yield* turn;
        assert.isTrue(interrupted(connecting));
        yield* Fiber.interrupt(connecting);
        assert.deepStrictEqual(yield* Connection.get, {
          _tag: "Disconnected",
          left: "silent.wallet",
        });
      }).pipe(app(), node()),
  );

  it.effect("fails as the wallet does when it gives no provider", () =>
    Effect.gen(function* () {
      const closed: Wallets.Wallet = {
        id: "closed.wallet",
        name: "Closed",
        provider: Effect.fail(
          new Signer.Error({ reason: { _tag: "Unknown" }, message: "The SDK did not load" }),
        ),
      };
      const error = yield* Effect.flip(Siwe.connect(closed, fields));
      assert.strictEqual(error.message, "The SDK did not load");
    }).pipe(app(), node()),
  );
});

describe("Siwe.connect, with the wallet the page is opened in", () => {
  const connected = {
    _tag: "Connected",
    wallet: "host.wallet",
    accounts: [alice],
    chainId: 1,
    host: true,
  };
  const left = { _tag: "Disconnected", left: "host.wallet" };

  /** A host the page is new to: it gives no account until its user said yes to a prompt. */
  const hosting = (answers: {
    readonly connect: ReturnType<typeof gives>;
    readonly requestAccounts: ReturnType<typeof gives>;
  }) => {
    const provider = scripted({
      eth_accounts: gives([]),
      eth_requestAccounts: answers.requestAccounts,
      wallet_connect: answers.connect,
      eth_chainId: gives("0x1"),
    });
    return { provider, wallet: { ...listed("host.wallet", provider), host: true } };
  };

  it.effect("signs in with one prompt after its user left it, and it is left no more", () =>
    Effect.gen(function* () {
      const message = yield* textFor(alice);
      const answers = [refuses(4001), signsAs(wire.alice, message)];
      const { provider, wallet } = hosting({
        connect: (params) => answers.shift()!(params),
        requestAccounts: gives([wire.alice]),
      });
      yield* Effect.gen(function* () {
        const states = yield* watched;
        assert.deepStrictEqual<unknown>(yield* Connection.reconnect, left);
        assert.deepStrictEqual(asked(provider), []);
        // A refusal leaves things as they were: the next page does not prompt by itself.
        const error = yield* Effect.flip(Siwe.connect(wallet, fields));
        assert.strictEqual(tagged(error), "SignerRejected");
        assert.deepStrictEqual<unknown>(yield* Connection.get, left);

        const signed = yield* Siwe.connect(wallet, fields);
        assert.deepStrictEqual(signed, { message, signature: ofConnect });
        assert.deepStrictEqual<unknown>(yield* Connection.reconnect, connected);
        yield* turn;
        const connecting = { ...left, _tag: "Connecting", wallet: "host.wallet" };
        assert.deepStrictEqual<ReadonlyArray<unknown>>(states, [
          left,
          connecting,
          left,
          connecting,
          connected,
        ]);
        assert.deepStrictEqual(asked(provider), ["wallet_connect", ...IN_ONE]);
      }).pipe(
        app({ initial: { _tag: "Disconnected", left: "host.wallet" } }, Wallets.of([wallet])),
      );
    }).pipe(node()),
  );

  it.effect("takes the place of the prompt the page opened by itself", () =>
    Effect.gen(function* () {
      const message = yield* textFor(alice);
      const first = yield* Deferred.make<unknown>();
      const prompts = [Deferred.await(first), Effect.succeed([wire.alice])];
      const { provider, wallet } = hosting({
        connect: signsAs(wire.alice, message),
        requestAccounts: () => prompts.shift()!,
      });
      yield* Effect.gen(function* () {
        const opening = yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        assert.deepStrictEqual(asked(provider), ["eth_accounts", "eth_requestAccounts"]);

        const signed = yield* Siwe.connect(wallet, fields);
        assert.deepStrictEqual(signed, { message, signature: ofConnect });
        yield* Fiber.join(opening);
        // The user answers the first prompt after all: it is not heard.
        yield* Deferred.succeed(first, [wire.bob]);
        yield* turn;
        assert.deepStrictEqual<unknown>(yield* Connection.get, connected);
        assert.deepStrictEqual(asked(provider).slice(2), IN_ONE);
        assert.strictEqual(provider.listenerCount("accountsChanged"), 1);
      }).pipe(app(undefined, Wallets.of([wallet])));
    }).pipe(node()),
  );

  it.effect("waits for the session the user just left to end, before it asks for another", () =>
    Effect.gen(function* () {
      const message = yield* textFor(alice);
      const { provider, wallet } = hosting({
        connect: signsAs(wire.alice, message),
        requestAccounts: gives([wire.alice]),
      });
      const ending = yield* Deferred.make<void>();
      const session = { ...wallet, disconnect: Deferred.await(ending) };
      yield* Effect.gen(function* () {
        yield* Connection.connect(session);
        const before = asked(provider).length;
        const leaving = yield* Effect.forkChild(Connection.disconnect);
        yield* turn;
        const signing = yield* Effect.forkChild(Siwe.connect(session, fields));
        yield* turn;
        assert.strictEqual(asked(provider).length, before);

        yield* Deferred.succeed(ending, undefined);
        yield* Fiber.join(leaving);
        const signed = yield* Fiber.join(signing);
        assert.deepStrictEqual(signed, { message, signature: ofConnect });
        assert.deepStrictEqual(asked(provider).slice(before), IN_ONE);
      }).pipe(app(undefined, Wallets.of([session])));
    }).pipe(node()),
  );
});

describe("Siwe.connect, given up half way", () => {
  /** A wallet with a popup, and what happened to it. Its user answers nothing but what a test says. */
  const popup = (
    answers: Record<string, ReturnType<typeof gives>>,
    closing: Effect.Effect<void> = Effect.void,
  ) => {
    const events: Array<string> = [];
    const note = (event: string) => Effect.sync(() => void events.push(event));
    const shows = (method: string) => () => Effect.andThen(note(method), Effect.never);
    const provider = scripted({
      wallet_connect: shows("wallet_connect"),
      eth_requestAccounts: gives([wire.alice]),
      eth_accounts: gives([wire.alice]),
      eth_chainId: gives("0x1"),
      personal_sign: shows("personal_sign"),
      ...answers,
    });
    const wallet: Wallets.Wallet = {
      ...listed("popup", provider),
      cancel: Effect.andThen(note("cancel"), closing),
      disconnect: note("disconnect"),
    };
    return { events, wallet };
  };
  const twoPrompts = { wallet_connect: refuses(4200) };
  const other = () => listed("other", walletWith(refuses(4200)));

  it.effect("takes the first prompt away, and the state is the one it had", () =>
    Effect.gen(function* () {
      const { events, wallet } = popup({});
      const click = yield* Effect.forkChild(Siwe.connect(wallet, fields));
      yield* turn;
      assert.deepStrictEqual(events, ["wallet_connect"]);
      yield* Fiber.interrupt(click);
      yield* turn;
      assert.deepStrictEqual(events, ["wallet_connect", "cancel"]);
      assert.deepStrictEqual(yield* Connection.get, { _tag: "Disconnected" });
    }).pipe(app(), node()),
  );

  it.effect("takes the second prompt away, and the wallet stays connected", () =>
    Effect.gen(function* () {
      const { events, wallet } = popup(twoPrompts, Effect.never);
      const click = yield* Effect.forkChild(Siwe.connect(wallet, fields));
      yield* turn;
      assert.deepStrictEqual(events, ["personal_sign"]);
      yield* Fiber.interrupt(click); // who gives up does not wait for the popup to close
      yield* turn;
      assert.deepStrictEqual(events, ["personal_sign", "cancel"]);
      assert.strictEqual((yield* Connection.get)._tag, "Connected");
    }).pipe(app(), node()),
  );

  it.effect("takes the second prompt away when another wallet is picked", () =>
    Effect.gen(function* () {
      const { events, wallet } = popup(twoPrompts);
      const click = yield* Effect.forkChild(Siwe.connect(wallet, fields));
      yield* turn;
      const signed = yield* Siwe.connect(other(), fields);
      yield* turn;
      assert.isTrue(interrupted(click));
      // it was connected: the wallet that takes its place ends that
      assert.deepStrictEqual(events, ["personal_sign", "cancel", "disconnect"]);
      assert.strictEqual(signed.signature, ofPersonalSign);
      assert.deepInclude(yield* Connection.get, { _tag: "Connected", wallet: "other" });
    }).pipe(app(), node()),
  );

  it.effect("closes the popup before the same wallet opens another", () =>
    Effect.gen(function* () {
      const closed = yield* Deferred.make<void>();
      const { events, wallet } = popup(twoPrompts, Deferred.await(closed));
      const first = yield* Effect.forkChild(Siwe.connect(wallet, fields));
      yield* turn;
      const second = yield* Effect.forkChild(Siwe.connect(wallet, fields));
      yield* turn;
      assert.isTrue(interrupted(first));
      assert.deepStrictEqual(events, ["personal_sign", "cancel"]);
      yield* Deferred.succeed(closed, undefined);
      yield* turn;
      assert.deepStrictEqual(events, ["personal_sign", "cancel", "personal_sign"]);
      yield* Fiber.interrupt(second);
    }).pipe(app(), node()),
  );

  it.effect("closes the popup, then ends the session, when the user disconnects", () =>
    Effect.gen(function* () {
      const { events, wallet } = popup(twoPrompts);
      const click = yield* Effect.forkChild(Siwe.connect(wallet, fields));
      yield* turn;
      yield* Connection.disconnect;
      yield* turn;
      assert.isTrue(interrupted(click));
      assert.deepStrictEqual(events, ["personal_sign", "cancel", "disconnect"]);
      assert.deepStrictEqual(yield* Connection.get, { _tag: "Disconnected", left: "popup" });
    }).pipe(app(), node()),
  );

  it.effect("leaves a wallet that answered alone: signed, refused, or nothing on the screen", () =>
    Effect.gen(function* () {
      const answered = [
        { ...twoPrompts, personal_sign: gives(ofPersonalSign) },
        { ...twoPrompts, personal_sign: refuses(4001) },
        { wallet_connect: refuses(4001) },
        { wallet_connect: signsAs(wire.alice, yield* textFor(alice)) },
        { ...twoPrompts, eth_chainId: () => Effect.never },
      ];
      for (const answers of answered) {
        const { events, wallet } = popup(answers);
        const click = yield* Effect.forkChild(Siwe.connect(wallet, fields));
        yield* turn;
        yield* Fiber.interrupt(click);
        yield* Connection.connect(other());
        yield* turn;
        // one that was connected ends its connection then, and shows nothing to take away
        assert.notInclude(events, "cancel");
      }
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
