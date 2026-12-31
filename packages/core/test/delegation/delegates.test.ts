import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { KeyValueStore } from "effect/persistence";
import { Reader } from "../../src/call/Reader.ts";
import { Bundler, SmartAccount } from "../../src/erc4337.ts";
import {
  Address,
  Connection,
  Delegation,
  Signer,
  Transport,
  Tx,
  Wallets,
} from "../../src/index.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { MockProvider, TestSigner } from "../../src/testing.ts";
import { simple7702 } from "../fixtures/delegates.ts";
import { Alice, alice, bob, keyOf, pay } from "../signer/local/kit.ts";
import { pool, set } from "../signer/local/pool.ts";
import { listed } from "../wallets/app.ts";

// A signer says whether its account can take the code of a contract as it sends. One that does not
// say so is asked for nothing: it would pass over the delegation, and nobody would hear of it.

const delegate = simple7702.address;
const one = pay(bob.address);
const safe = `0x${"5a".repeat(20)}` as Address.Address;

/** The key of alice, which signs what `Tx.delegate` asks: these signers have none. */
const Authorizes = Layer.effect(Signer.Authorizer)(Signer.Authorizer).pipe(Layer.provide(Alice));
const Once = Tx.Once.stored.pipe(Layer.provide(KeyValueStore.layerMemory));
const unread = Effect.provideService(Reader, {
  read: () => Effect.die("nothing is read"),
} as Partial<Reader> as Reader);

/** All that sends, or signs, from an account. */
const verbs = (from: Address.Address) => ({
  "Tx.submit": Tx.submit(one, { from }).pipe(Tx.delegate(delegate)),
  "Tx.send": Tx.send(one, { from }).pipe(Tx.delegate(delegate)),
  "Tx.send of a list": Tx.send([one, one], { from }).pipe(Tx.delegate(delegate)),
  "Tx.sendOnce": Tx.sendOnce(one, { key: "one", from }).pipe(Tx.delegate(delegate)),
  "Delegation.set": Delegation.set(delegate).pipe(Tx.from(from)),
  "Signer.signTransaction": Signer.signTransaction(one, { from, fields: set }).pipe(
    Tx.delegate(delegate),
  ),
});
type Verb = keyof ReturnType<typeof verbs>;

/** A browser wallet of alice's. */
const provider = () =>
  MockProvider.make([
    { method: "eth_accounts", respond: () => Effect.succeed([alice.address]) },
    { method: "eth_requestAccounts", respond: () => Effect.succeed([alice.address]) },
    { method: "eth_chainId", respond: () => Effect.succeed("0x7a69") },
  ]);

/** Alice's wallet, connected. */
const Connected = (wallet: MockProvider.MockProvider) =>
  Signer.connected().pipe(
    Layer.provide(
      Layer.effectDiscard(Connection.connect(listed("some.wallet", wallet))).pipe(
        Layer.provideMerge(Connection.layer()),
        Layer.provide(Wallets.of([])),
      ),
    ),
  );

const Bundling = Layer.effect(Bundler.Bundler)(
  Effect.map(Transport.Transport, (transport) => ({
    transport,
    chainId: 31337,
    fees: Effect.never,
  })),
);

const WALLET =
  "A wallet takes no authorization from a program (EIP-7702): it decides itself what its account runs. Sign with a key, or ask the wallet for an atomic batch";
const WALLET_KEEPS =
  "A wallet takes no authorization from a program (EIP-7702): it decides itself what its account runs. Sign with a key, or revoke it in the wallet";

/**
 * Each signer of the library that never delegates: its account, and what it says of a send, of a
 * signature, and of a send that takes the code away.
 */
const signers: Record<
  string,
  {
    readonly layer: (
      wallet: MockProvider.MockProvider,
    ) => Layer.Layer<Signer.Signer | Signer.Sender, any, any>;
    readonly from: Address.Address;
    readonly sent: string;
    readonly signed: string;
    readonly revoked: string;
  }
> = {
  "Signer.wallet": {
    layer: (wallet) => Signer.wallet(wallet),
    from: alice.address,
    sent: WALLET,
    signed: WALLET,
    revoked: WALLET_KEEPS,
  },
  "Signer.connected": {
    layer: Connected,
    from: alice.address,
    sent: WALLET,
    signed: WALLET,
    revoked: WALLET_KEEPS,
  },
  "Signer.all, for the account of a wallet": {
    layer: (wallet) => Signer.all([Signer.wallet(wallet), Signer.privateKey(keyOf(bob))]),
    from: alice.address,
    sent: WALLET,
    signed: WALLET,
    revoked: WALLET_KEEPS,
  },
  "Safe.signer": {
    layer: () => Safe.signer(safe).pipe(Layer.provide([Alice, SafeQueue.memory])),
    from: safe,
    sent: `The Safe ${safe} is a contract, and cannot take the code of ${delegate}: Tx.delegate is for the account of a key`,
    signed:
      "A Safe signs no transaction of a node: Safe.sign gives the signature of an owner, for Safe.execute",
    revoked: `The Safe ${safe} is a contract, and cannot give up its code: Delegation.revoke is for the account of a key`,
  },
  "SmartAccount.signer": {
    layer: () =>
      SmartAccount.signer(SmartAccount.simple7702Delegated()).pipe(
        Layer.provide([Alice, Bundling]),
      ),
    from: alice.address,
    sent: `A smart account does not take the code of ${delegate} as it sends: Tx.delegate is for a signer with a key, and SmartAccount.simple7702 delegates in its first operation`,
    signed:
      "A smart account signs user operations, and no transaction: UserOperation.prepare and sign give one",
    revoked:
      "A smart account does not give up its code as it sends: Delegation.revoke is for a signer with a key",
  },
  TestSigner: {
    layer: () => TestSigner.layer(),
    from: alice.address,
    sent: "TestSigner holds no key: its account signs no authorization, so it delegates to nothing",
    signed: "TestSigner holds no key: it signs nothing without sending",
    revoked:
      "TestSigner holds no key: its account signs no authorization, so it delegates to nothing",
  },
};

describe("a signer of the library whose account does not delegate as it sends", () => {
  for (const [name, { layer, from, sent, signed, revoked }] of Object.entries(signers)) {
    for (const verb of Object.keys(verbs(from)) as ReadonlyArray<Verb>) {
      it.effect(`${name} says why to ${verb}, before anything is asked`, () => {
        const node = pool();
        const wallet = provider();
        return Effect.gen(function* () {
          const before = wallet.requests.length;
          const asks = yield* node.asks(
            Effect.gen(function* () {
              const error = yield* Effect.flip(verbs(from)[verb] as Effect.Effect<unknown, any>);
              assert.instanceOf(error, Tx.Unsupported);
              assert.deepStrictEqual(error.reason, { _tag: "Signing" });
              assert.strictEqual(error.message, verb === "Signer.signTransaction" ? signed : sent);
            }),
          );
          assert.deepStrictEqual(asks, []);
          // which of its signers has the account is all that `Signer.all` asks
          assert.deepStrictEqual(
            wallet.requests.slice(before).filter(({ method }) => method !== "eth_accounts"),
            [],
          );
        }).pipe(
          Effect.provide(Layer.mergeAll(layer(wallet), Authorizes, Once)),
          unread,
          node.provide,
        ) as Effect.Effect<void>;
      });
    }

    it.effect(
      `${name} says why it takes no code away`,
      () =>
        Effect.gen(function* () {
          for (const send of [
            Delegation.revoke.pipe(Tx.from(from)),
            Tx.send(one, { from }).pipe(Tx.delegate(Address.zero)),
          ]) {
            const error = yield* Effect.flip(send);
            assert.instanceOf(error, Tx.Unsupported);
            assert.strictEqual(error.message, revoked);
          }
        }).pipe(
          Effect.provide(Layer.mergeAll(layer(provider()), Authorizes)),
          unread,
          pool().provide,
        ) as Effect.Effect<void>,
    );
  }
});

type Request = Parameters<Signer.Sender["Service"]["submit"]>[0];

/** A sender a program writes: what it was asked, and it sends nothing. */
const written = (delegates?: Signer.Sender["Service"]["delegates"]) => {
  const asked: Array<Address.Address> = [];
  const requests: Array<Request> = [];
  const failing = Effect.fail(
    new Signer.Error({ reason: { _tag: "Unknown" }, message: "It is a test" }),
  );
  const service = Signer.Sender.of({
    accounts: Effect.succeed([alice.address]),
    capabilities: () => Effect.succeed({ atomic: "unsupported", unattended: true, all: {} }),
    submit: (request) =>
      Effect.suspend(() => {
        requests.push(request);
        return failing;
      }),
    replace: () => failing,
    status: () => failing,
    signTransaction: (from, call, fields) =>
      Effect.suspend(() => {
        requests.push({ from, calls: [call], atomic: false, chainId: 31337, fields });
        return failing;
      }),
    ...(delegates && {
      delegates: (account) =>
        Effect.suspend(() => {
          asked.push(account);
          return delegates(account);
        }),
    }),
  });
  const layer = Layer.mergeAll(Alice, Once).pipe(
    Layer.merge(Layer.succeed(Signer.Sender)(service)),
  );
  return { asked, requests, layer };
};

/** What a verb fails with, through a signer. */
const failure = (verb: Verb, layer: ReturnType<typeof written>["layer"]) =>
  Effect.flip(verbs(alice.address)[verb] as Effect.Effect<unknown, any, any>).pipe(
    Effect.provide(layer),
  ) as Effect.Effect<any>;

describe("a signer of a program", () => {
  it.effect("one that leaves delegates out is not asked for its accounts", () => {
    const { layer } = written();
    return Effect.gen(function* () {
      const sender = yield* Signer.Sender;
      const silent = { ...sender, accounts: Effect.die("asked for accounts") };
      for (const [send, asked] of [
        [Delegation.set(delegate), `take the code of ${delegate}`],
        [Delegation.revoke, "give up its code"],
      ] as const) {
        const error = yield* Effect.flip(Effect.provideService(send, Signer.Sender, silent));
        assert.instanceOf(error, Tx.Unsupported);
        assert.strictEqual(error.reason._tag, "Signing");
        assert.strictEqual(
          error.message,
          `This signer does not say that its account can ${asked} (EIP-7702), so nothing was sent: it may pass over that in silence. Use a signer with a key. One of your own says so with \`delegates\``,
        );
      }
    }).pipe(Effect.provide(layer), pool().provide);
  });

  for (const verb of Object.keys(verbs(alice.address)) as ReadonlyArray<Verb>) {
    it.effect(`that leaves \`delegates\` out is not asked for ${verb}`, () => {
      const node = pool();
      const { requests, layer } = written();
      return Effect.gen(function* () {
        const error = yield* failure(verb, layer);
        assert.instanceOf(error, Tx.Unsupported);
        assert.deepStrictEqual(error.reason, { _tag: "Signing" });
        assert.include(error.message, delegate);
        assert.include(
          error.message,
          verb === "Signer.signTransaction" ? "nothing was signed" : "nothing was sent",
        );
        assert.deepStrictEqual(requests, []);
        assert.strictEqual(node.sends.length, 0);
      }).pipe(node.provide);
    });

    it.effect(`that says no is asked once, and for nothing else, by ${verb}`, () => {
      const node = pool();
      const { asked, requests, layer } = written(() => Effect.succeed(false));
      return Effect.gen(function* () {
        assert.instanceOf(yield* failure(verb, layer), Tx.Unsupported);
        assert.deepStrictEqual(asked, [alice.address]);
        assert.deepStrictEqual(requests, []);
      }).pipe(node.provide);
    });

    it.effect(`that says yes is asked once by ${verb}, and is given the delegation`, () => {
      const node = pool();
      node.state.price = "0x1";
      const { asked, requests, layer } = written(() => Effect.succeed(true));
      return Effect.gen(function* () {
        assert.strictEqual((yield* failure(verb, layer)).message, "It is a test");
        assert.deepStrictEqual(asked, [alice.address]);
        assert.strictEqual(requests.length, 1);
        const { delegate: given, fields } = requests[0]!;
        const lists = [fields].flat().flatMap((each) => each?.authorizationList ?? []);
        assert.deepStrictEqual(
          [given?.address ?? lists[0]?.address, lists.length],
          verb === "Signer.signTransaction" ? [delegate, 1] : [delegate, 0],
        );
      }).pipe(node.provide);
    });
  }

  it.effect("that cannot tell fails the send with its own failure", () => {
    const node = pool();
    const { requests, layer } = written(() =>
      Effect.fail(new Signer.Error({ reason: { _tag: "Unauthorized" }, message: "Not mine" })),
    );
    return Effect.gen(function* () {
      const error = yield* failure("Tx.send", layer);
      assert.strictEqual(error.message, "Not mine");
      assert.deepStrictEqual(requests, []);
    }).pipe(node.provide);
  });

  it.effect("is not asked by a send without a delegation", () => {
    const node = pool();
    const { asked, requests, layer } = written(() => Effect.succeed(false));
    return Effect.gen(function* () {
      yield* Effect.flip(Tx.send(one)).pipe(Effect.provide(layer));
      assert.deepStrictEqual(asked, []);
      assert.strictEqual(requests.length, 1);
    }).pipe(node.provide);
  });
});

describe("Delegation.batching over a signer of a program", () => {
  const two = [pay(bob.address, 1n), pay(bob.address, 2n)];

  it.effect("sends one by one when it does not delegate", () => {
    const node = pool();
    const { requests, layer } = written();
    return Effect.gen(function* () {
      yield* Effect.flip(Tx.send(two));
      assert.deepStrictEqual(
        requests.map(({ calls, delegate }) => [calls, delegate]),
        [[two.slice(0, 1), undefined]],
      );
    }).pipe(Effect.provide(layer.pipe(Delegation.batching(Delegation.simple7702))), node.provide);
  });

  it.effect("sends nothing when the calls have to go as one", () => {
    const node = pool();
    const { requests, layer } = written();
    return Effect.gen(function* () {
      const error = yield* Effect.flip(Tx.send(two, { batch: "atomic" }));
      assert.instanceOf(error, Tx.Unsupported);
      assert.deepStrictEqual(error.reason, { _tag: "Atomic" });
      assert.include(error.message, delegate);
      assert.deepStrictEqual(requests, []);
    }).pipe(Effect.provide(layer.pipe(Delegation.batching(Delegation.simple7702))), node.provide);
  });

  it.effect("has it delegate, asked once, when it says that it can", () => {
    const node = pool();
    const { asked, requests, layer } = written(() => Effect.succeed(true));
    return Effect.gen(function* () {
      yield* Effect.flip(Tx.send(two, { batch: "atomic" }));
      assert.deepStrictEqual(asked, [alice.address]);
      assert.deepStrictEqual(
        requests.map((request) => [request.calls.length, request.delegate?.address]),
        [[1, delegate]],
      );
    }).pipe(Effect.provide(layer.pipe(Delegation.batching(Delegation.simple7702))), node.provide);
  });
});

describe("Signer.all", () => {
  it.effect("asks the signer that has the account", () => {
    const node = pool();
    const { asked, layer } = written(() => Effect.succeed(true));
    return Effect.gen(function* () {
      const sender = yield* Signer.Sender;
      const { delegates } = sender;
      assert.isDefined(delegates);
      assert.isTrue(yield* delegates(alice.address));
      assert.deepStrictEqual(asked, [alice.address]);
      assert.isTrue(yield* delegates(bob.address));
      assert.deepStrictEqual(asked, [alice.address]);
    }).pipe(Effect.provide(Signer.all([layer, Signer.privateKey(keyOf(bob))])), node.provide);
  });
});
