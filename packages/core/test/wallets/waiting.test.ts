import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Logger, Option, Stream, SubscriptionRef } from "effect";
import { TestClock } from "effect/testing";
import { type Address, Connection, type Hex, Signer, type Wallets } from "../../src/index.ts";
import { Siwe } from "../../src/siwe.ts";
import {
  alice,
  asked,
  gives,
  HASH,
  node,
  on,
  submission,
  tagged,
  transfer,
  wire,
} from "../signer/wallet/scripted.ts";
import { app, followed, listed } from "./app.ts";

/** Lets what was asked reach the wallet, and what is said of it reach the page. */
const turn = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve))).pipe(
  Effect.repeat({ times: 20 }),
);

/** What each value was asked for, in order. */
const kinds = (seen: ReadonlyArray<Connection.Waiting | undefined>) =>
  seen.map((waiting) => waiting?.for);

/** Asks, and gives the wallet the time to show it. */
const asks = <A, E, R>(request: Effect.Effect<A, E, R>) =>
  Effect.tap(Effect.forkChild(request), () => turn);

const SIGNATURE = `0x${"5a".repeat(65)}`;

/** What a wallet answers each request with, once its user said yes. */
const YES: Readonly<Record<string, unknown>> = {
  personal_sign: SIGNATURE,
  eth_signTypedData_v4: SIGNATURE,
  eth_sendTransaction: HASH,
  eth_signTransaction: "0x",
  wallet_sendCalls: { id: "0x01" },
  wallet_switchEthereumChain: null,
  wallet_watchAsset: true,
};

/** A wallet on mainnet, whose user answers each request when the test says. */
const slow = (id = "slow.wallet") => {
  const prompts: Array<() => void> = [];
  const { provider, state } = on(1, {
    eth_requestAccounts: gives([wire.alice]),
    ...Object.fromEntries(
      Object.entries(YES).map(([method, answer]) => [
        method,
        (params: any) =>
          Effect.callback<unknown>((resume) => {
            prompts.push(() => {
              if (method === "wallet_switchEthereumChain") {
                state.chainId = Number(params[0].chainId);
              }
              resume(Effect.succeed(answer));
            });
          }),
      ]),
    ),
  });
  return {
    provider,
    wallet: listed(id, provider),
    /** The user says yes to one of the prompts: the first, or the one that opened last. */
    approve: (which: "first" | "last" = "first") =>
      Effect.andThen(
        Effect.sync(() => (which === "first" ? prompts.shift()! : prompts.pop()!)()),
        turn,
      ),
  };
};

const pay = (chainId = 1) =>
  Effect.flatMap(Signer.Sender, (sender) => sender.submit({ ...submission, chainId }));
const hello = "0x68656c6c6f" as Hex.Hex;
const sign = Effect.flatMap(Signer.Signer, (signer) => signer.signMessage(alice, hello));

describe("Connection.waiting", () => {
  it.effect("is the wallet that is asked to connect, until its user says yes or no", () =>
    Effect.gen(function* () {
      const seen = yield* followed;
      const answers = [Effect.succeed([wire.alice]), Effect.fail({ code: 4001, message: "No" })];
      for (const answer of answers) {
        const answered = yield* Deferred.make<unknown, unknown>();
        const { provider } = on(1, { eth_requestAccounts: () => Deferred.await(answered) });
        yield* asks(Effect.exit(Connection.connect(listed("slow.wallet", provider))));
        assert.deepInclude(seen.at(-1), { wallet: "slow.wallet", shows: Option.none() });
        yield* Deferred.complete(answered, answer);
        yield* turn;
      }
      assert.deepStrictEqual(kinds(seen), [undefined, "Connect", undefined, "Connect", undefined]);
      assert.notStrictEqual(seen[1]!.id, seen[3]!.id);
    }).pipe(app()),
  );

  it.effect("tells a payment from a message, a chain and a token, each until it is answered", () =>
    Effect.gen(function* () {
      const { approve, wallet } = slow();
      yield* Connection.connect(wallet);
      const signer = yield* Signer.Signer;
      const sender = yield* Signer.Sender;
      const typed = (domain: Signer.TypedData["domain"]) =>
        signer.signTypedData(alice, {
          domain,
          types: { Note: [{ name: "text", type: "string" }] },
          primaryType: "Note",
          message: { text: "hello" },
        });
      const address = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" as Address.Address;
      const seen = yield* followed;
      const requests: ReadonlyArray<
        readonly [Connection.Waiting["for"], Effect.Effect<unknown, unknown, any>]
      > = [
        ["Send", pay()],
        ["Send", sender.submit({ ...submission, calls: [transfer, transfer] })],
        // what it signed is no transaction: the program fails, and nothing waits
        ["Send", Effect.flip(sender.signTransaction(alice, transfer, {}))],
        ["Sign", sign],
        ["Sign", typed({ name: "Notes" })],
        ["Sign", typed({ name: "Notes", chainId: 1 })],
        ["Watch", Connection.watchAsset({ type: "ERC20", options: { address } })],
        ["Switch", Connection.switchChain(10)],
      ];
      for (const [what, request] of requests) {
        const asking = yield* asks(request);
        assert.strictEqual(seen.at(-1)?.for, what);
        yield* approve();
        yield* Fiber.join(asking);
        assert.isUndefined(seen.at(-1));
      }
      assert.deepStrictEqual(
        kinds(seen),
        [undefined].concat(requests.flatMap(([what]) => [what, undefined]) as []),
      );
    }).pipe(Effect.provide(Signer.connected()), app(), node()),
  );

  it.effect("is the switch first, then the payment it was for", () =>
    Effect.gen(function* () {
      const { approve, wallet } = slow();
      yield* Connection.connect(wallet);
      const seen = yield* followed;
      const paying = yield* asks(pay(10));
      yield* approve();
      yield* approve();
      yield* Fiber.join(paying);
      const requests = seen.filter((waiting) => waiting !== undefined);
      assert.deepStrictEqual(kinds(requests), ["Switch", "Send"]);
      assert.notStrictEqual(requests[0]!.id, requests[1]!.id);
      assert.isUndefined(seen.at(-1));
    }).pipe(Effect.provide(Signer.connected()), app(), node(10)),
  );

  it.effect("is the one asked last of two, whichever signer asked, then the other again", () =>
    Effect.gen(function* () {
      const { approve, provider, wallet } = slow();
      yield* Connection.connect(wallet);
      const seen = yield* followed;
      yield* asks(pay());
      yield* asks(Effect.provide(sign, Signer.wallet(provider), { local: true }));
      assert.deepStrictEqual(kinds(seen), [undefined, "Send", "Sign"]);
      yield* approve("last");
      assert.deepStrictEqual(seen[3], seen[1]);
      yield* approve();
      assert.isUndefined(seen[4]);
      // answered in the order they were asked, the first one is not seen again
      yield* asks(sign);
      yield* asks(sign);
      yield* approve();
      yield* approve();
      assert.deepStrictEqual(kinds(seen.slice(5)), ["Sign", "Sign", undefined]);
    }).pipe(Effect.provide(Signer.connected()), app(), node()),
  );

  it.effect("is a payment once the wallet is asked, and not while it waits for its turn", () =>
    Effect.gen(function* () {
      const { approve, provider, wallet } = slow();
      yield* Connection.connect(wallet);
      const seen = yield* followed;
      yield* asks(pay());
      yield* asks(pay());
      assert.deepStrictEqual(kinds(seen), [undefined, "Send"]);
      // a minute with no answer: the next one is asked
      yield* TestClock.adjust("61 seconds");
      yield* turn;
      assert.deepStrictEqual(kinds(seen), [undefined, "Send", "Send"]);
      assert.notStrictEqual(seen[1]!.id, seen[2]!.id);
      assert.deepStrictEqual(asked(provider).slice(-2), ["eth_chainId", "eth_sendTransaction"]);
      yield* approve();
      assert.lengthOf(seen, 3);
      yield* approve();
      assert.isUndefined(seen[3]);
    }).pipe(Effect.provide(Signer.connected()), app(), node()),
  );

  it.effect("is nothing once the program gave it up, though the wallet shows it still", () =>
    Effect.gen(function* () {
      const { approve, wallet } = slow();
      yield* Connection.connect(wallet);
      const seen = yield* followed;
      yield* Fiber.interrupt(yield* asks(pay()));
      yield* turn;
      assert.deepStrictEqual(kinds(seen), [undefined, "Send", undefined]);
      // it may be paid still: the wallet is not moved under it
      const error = yield* Effect.flip(Connection.switchChain(10));
      assert.strictEqual(tagged(error), "SignerError RequestPending");
      yield* approve();
      assert.lengthOf(seen, 3);
    }).pipe(Effect.provide(Signer.connected()), app(), node()),
  );

  it.effect("is both prompts of a sign-in, one after the other", () =>
    Effect.gen(function* () {
      const { approve, provider, wallet } = slow();
      const seen = yield* followed;
      const site = { domain: "app.example.com", uri: "https://app.example.com" };
      const signIn = Siwe.connect(wallet, { ...site, chainId: 1, nonce: "32891756" });
      const signing = yield* asks(signIn);
      assert.deepInclude(seen.at(-1), { wallet: "slow.wallet", for: "Sign" });
      // a message holds nothing back: a payment is asked beside it
      yield* asks(Effect.provide(pay(), Signer.connected(), { local: true }));
      assert.strictEqual(seen.at(-1)?.for, "Send");
      yield* approve("last");
      yield* approve();
      assert.strictEqual((yield* Fiber.join(signing)).signature, SIGNATURE);
      assert.isUndefined(seen.at(-1));
      const givenUp = yield* asks(signIn);
      yield* Fiber.interrupt(givenUp);
      yield* turn;
      assert.isUndefined(seen.at(-1));
      assert.include(asked(provider), "personal_sign");
    }).pipe(app(), node()),
  );

  it.effect("is of the wallet that is connected, or of the one that is asked to connect", () =>
    Effect.gen(function* () {
      const one = slow("one.wallet");
      yield* Connection.connect(one.wallet);
      const seen = yield* followed;
      yield* asks(pay());
      const answered = yield* Deferred.make<unknown>();
      const { provider } = on(1, { eth_requestAccounts: () => Deferred.await(answered) });
      const other = Connection.connect(listed("other.wallet", provider));
      const connecting = yield* asks(other);
      assert.deepInclude(seen.at(-1), { wallet: "other.wallet", for: "Connect" });
      const connect = seen.at(-1);
      yield* asks(Effect.provide(sign, Signer.wallet(one.provider), { local: true }));
      assert.deepInclude(seen.at(-1), { wallet: "one.wallet", for: "Sign" });
      yield* one.approve("last");
      assert.deepStrictEqual(seen.at(-1), connect);
      yield* Connection.cancel;
      yield* turn;
      assert.deepStrictEqual(seen.at(-1), seen[1]);
      assert.isDefined(connecting.pollUnsafe());
      yield* Deferred.succeed(answered, [wire.alice]);
      yield* other;
      yield* turn;
      // the payment waits in a wallet that its user left
      assert.isUndefined(seen.at(-1));
      yield* Connection.connect(one.wallet);
      yield* turn;
      assert.deepStrictEqual(seen.at(-1), seen[1]);
      yield* Connection.disconnect;
      yield* turn;
      assert.isUndefined(seen.at(-1));
    }).pipe(Effect.provide(Signer.connected()), app(), node()),
  );

  describe("shows", () => {
    const code = (uri: string) =>
      Option.some<Wallets.Shown>({ _tag: "Code", uri, cancel: Effect.void });

    it.effect("is what the wallet says, followed for as long as a request waits in it", () =>
      Effect.gen(function* () {
        const { approve, wallet } = slow();
        const said = yield* SubscriptionRef.make(Option.none<Wallets.Shown>());
        let followers = 0;
        const counted = Effect.acquireRelease(
          Effect.sync(() => followers++),
          () => Effect.sync(() => followers--),
        );
        const shows = Stream.unwrap(Effect.as(counted, SubscriptionRef.changes(said)));
        yield* Connection.connect({ ...wallet, shows });
        const seen = yield* followed;
        assert.strictEqual(followers, 0);
        yield* asks(sign);
        assert.strictEqual(followers, 1);
        for (const shown of [code("wc:1"), code("wc:2"), Option.none()]) {
          yield* SubscriptionRef.set(said, shown);
          yield* turn;
        }
        const { id } = seen[1]!;
        const request = { id, wallet: "slow.wallet", for: "Sign" } as const;
        assert.deepStrictEqual(
          seen.slice(1).map((waiting) => Option.getOrUndefined(waiting!.shows)?._tag),
          [undefined, "Code", "Code", undefined],
        );
        for (const waiting of seen.slice(1)) assert.deepInclude(waiting, request);
        yield* approve();
        assert.isUndefined(seen.at(-1));
        assert.strictEqual(followers, 0);
      }).pipe(Effect.provide(Signer.connected()), app(), node()),
    );

    it.effect("is a warning when the wallet dies of it, and the request is still there", () => {
      const warnings: Array<unknown> = [];
      return Effect.gen(function* () {
        const { approve, wallet } = slow();
        // nobody says when this code is over
        const shows = Stream.concat(Stream.make(code("wc:1")), Stream.die("a bug of the wallet"));
        yield* Connection.connect({ ...wallet, shows });
        const seen = yield* followed;
        for (const _ of [1, 2]) {
          yield* asks(sign);
          assert.deepInclude(seen.at(-1), { for: "Sign", shows: Option.none() });
          yield* approve();
        }
        assert.isUndefined(seen.at(-1));
        assert.lengthOf(warnings, 2);
        assert.include(String(warnings[0]), "slow.wallet broke");
      }).pipe(
        Effect.provide(Signer.connected()),
        app(),
        node(),
        Effect.provide(Logger.layer([Logger.make(({ message }) => void warnings.push(message))])),
      );
    });
  });
});
