/** The operation that puts an account on the chain goes alone, and the others wait for it. */
import { assert } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Option, Schema } from "effect";
import { Bundler, EntryPoint, Passkey, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import {
  type _,
  Abi,
  type Address,
  Contract,
  Delegation,
  Fn,
  RpcError,
  Signer,
  Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil } from "../../src/rpc.ts";
import * as Operation from "../../src/rpc/shapes/bundler/UserOperation.ts";
import { TestBundler, TestPasskey } from "../../src/testing.ts";
import { InsufficientBalance, Token } from "../contract/definitions.ts";
import { accounts } from "../crypto/keys.ts";
import { hurriedAnvil as anvil } from "../harness/anvil.ts";
import { jump } from "../harness/hurry.ts";
import { eventually, quickly } from "../tx/kit.ts";
import { chain, newcomers, OfKey } from "./delegated.ts";
import {
  between,
  betweenNode,
  bob,
  bundled,
  deployed,
  funded,
  giving,
  key,
  Mine,
  recorded,
  setup,
  silence,
} from "./kit.ts";

const Manual = TestBundler.layer({ manual: true });
const together = { concurrency: "unbounded" } as const;

/** Whether each operation deploys the account, in the order the bundler was given them. */
const deploying = (operations: ReadonlyArray<Record<string, string>>) =>
  operations.map(({ initCode }) => initCode !== "0x");

/** Whether each operation delegates the account of a key. */
const delegating = (operations: ReadonlyArray<Record<string, string>>) =>
  operations.map(({ eip7702Auth }) => eip7702Auth !== undefined);

/** The hash that a bundler answers with when it takes an operation: what it was given is on the wire. */
const hashOf = ([wire, address]: ReadonlyArray<unknown>) =>
  Schema.decodeUnknownEffect(Operation.schema)(wire).pipe(
    Effect.flatMap((operation) =>
      UserOperation.hash(operation, {
        entryPoint: { ...EntryPoint.v08, address: address as Address.Address },
        chainId: 31337,
      }),
    ),
    Effect.orDie,
  );

/**
 * Keeps the first estimate from its answer, and with it the first send at its place, until the test
 * lets it go. Which of two sends has the place is for the node to say: each asks it something
 * before, and the answers come in any order.
 */
const holding = () => {
  const answer = Deferred.makeUnsafe<void>();
  let isHeld = false;
  let open = 0;
  const change: Parameters<typeof between>[0] = (request) => (method, params) =>
    Effect.suspend(() => {
      open += 1;
      const isFirst = !isHeld && method === "eth_estimateUserOperationGas";
      if (isFirst) isHeld = true;
      return isFirst
        ? Effect.andThen(Deferred.await(answer), request(method, params))
        : request(method, params);
    }).pipe(Effect.ensuring(Effect.sync(() => void (open -= 1))));
  return {
    /** Until it is held, and nothing else is on its way: any other send is behind it. */
    alone: eventually(() => isHeld && open === 1),
    release: Deferred.succeed(answer, undefined),
    provide: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      betweenNode(change)(between(change)(effect)),
  };
};

anvil("The first operation of an account", (it) => {
  it.effect("goes alone when several are sent at once, and all of them run", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const mint = Tx.send(Token(token).mint(me, 10n));
        yield* Effect.all([mint, mint, mint, mint], together);
        assert.strictEqual(yield* Token(token).balanceOf(me), 40n);
      }).pipe(Effect.provide(Mine()), provide);
      assert.deepStrictEqual(deploying(operations), [true, false, false, false]);
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("may call the account itself: it has its contract in the same operation", () =>
    Effect.gen(function* () {
      yield* setup;
      const Owners = Contract.make({
        addOwnerAddress: Fn.nonpayable<[owner: _]>()("addOwnerAddress", { inputs: [Abi.address] }),
        isOwnerAddress: Fn.view<[account: _]>()("isOwnerAddress", {
          inputs: [Abi.address],
          outputs: Abi.bool,
        }),
      });
      yield* Effect.gen(function* () {
        const mine = Owners(yield* funded);
        yield* Tx.send(mine.addOwnerAddress(bob));
        assert.isTrue(yield* mine.isOwnerAddress(bob));
      }).pipe(Effect.provide(Mine()));
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("is waited for before a person is asked for the next one", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, lookedFor, provide } = recorded();
      yield* Effect.gen(function* () {
        const passkey = yield* Passkey.Passkey;
        let dialogs = 0;
        const Counted = Layer.succeed(Passkey.Passkey)({
          ...passkey,
          sign: (credential, challenge) =>
            Effect.suspend(() => {
              dialogs += 1;
              return passkey.sign(credential, challenge);
            }),
        });
        const saved = yield* Passkey.create({ name: "Ada" });
        const App = SmartAccount.signer(SmartAccount.coinbasePasskey(saved)).pipe(
          Layer.provide(Counted),
        );
        yield* Effect.gen(function* () {
          const mint = Token(token).mint(yield* funded, 10n);
          const first = yield* Tx.submit(mint);
          assert(first._tag === "Handle");
          const second = yield* Effect.forkChild(Tx.submit(mint));
          yield* lookedFor(first);
          assert.deepStrictEqual([dialogs, operations.length], [1, 1]);
          yield* TestBundler.bundle;
          const next = yield* Fiber.join(second);
          assert.deepStrictEqual([dialogs, operations.length], [2, 2]);
          yield* TestBundler.bundle;
          yield* Effect.all([Tx.wait(first), Tx.wait(next)]);
        }).pipe(Effect.provide(App));
      }).pipe(Effect.provide(TestPasskey.layer()), provide);
      assert.deepStrictEqual(deploying(operations), [true, false]);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("puts the account there when its calls revert too: the next one goes", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, lookedFor, provide } = recorded();
      const Ada = Signer.privateKey(key(6));
      const ada = accounts[6]!.address;
      yield* Effect.gen(function* () {
        const me = yield* funded;
        yield* Tx.send(Token(token).mint(ada, 10n)).pipe(Effect.provide(Ada));
        yield* Tx.send(Token(token).approve(me, 10n)).pipe(Effect.provide(Ada));
        const first = yield* Tx.submit(Token(token).transferFrom(ada, bob, 10n));
        assert(first._tag === "Handle");
        const second = yield* Effect.forkChild(Tx.submit(Token(token).mint(bob, 1n)));
        yield* lookedFor(first);
        // Ada has spent the tokens when the first operation runs
        yield* Tx.send(Token(token).transfer(accounts[7]!.address, 10n)).pipe(Effect.provide(Ada));
        yield* TestBundler.bundle;
        const next = yield* Fiber.join(second);
        yield* TestBundler.bundle;
        const error = yield* Effect.flip(Tx.wait(first, { errors: [InsufficientBalance] }));
        assert.strictEqual(error._tag, "TxReverted");
        yield* Tx.wait(next);
      }).pipe(Effect.provide(Mine()), provide);
      assert.deepStrictEqual(deploying(operations), [true, false]);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 1n);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect(
    "leaves its place when it is refused as it is prepared: the next one is the first",
    () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        const { operations, provide } = recorded();
        const held = holding();
        yield* Effect.gen(function* () {
          const me = yield* funded;
          const bad = yield* Effect.forkChild(Tx.submit(Token(token).transfer(bob, 1n)));
          yield* held.alone;
          const behind = yield* Effect.forkChild(Tx.submit(giving(token, me)), {
            startImmediately: true,
          });
          yield* held.alone;
          assert.strictEqual(operations.length, 0);
          yield* held.release;
          assert.strictEqual((yield* Effect.flip(Fiber.join(bad)))._tag, "TxReverted");
          const good = yield* Fiber.join(behind);
          yield* TestBundler.bundle;
          yield* Tx.wait(good);
        }).pipe(Effect.provide(Mine()), provide, held.provide);
        assert.deepStrictEqual(deploying(operations), [true]);
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      }).pipe(Effect.provide(Manual)),
  );

  for (const [who, deploy] of [
    [
      "another program, on a nonce of its own",
      Effect.flatMap(Signer.address, (me) => Tx.send({ to: me, value: 0n })).pipe(
        Effect.provide(
          SmartAccount.signer(SmartAccount.coinbase(), { firstNonceKey: 9n }).pipe(
            Layer.provide([Signer.privateKey(key(0)), TestBundler.layer()]),
          ),
        ),
      ),
    ],
    ["somebody who called its factory", deployed()],
  ] as const) {
    it.effect(`leaves its place as the account is there without it, by ${who}`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        const { operations, lookedFor, provide } = recorded();
        yield* Effect.gen(function* () {
          const first = yield* Tx.submit(giving(token, yield* funded));
          assert(first._tag === "Handle");
          const behind = yield* Effect.forkChild(Tx.submit(Token(token).mint(bob, 1n)));
          yield* lookedFor(first);
          // the next look sees it: no reorg has to be waited for before another payment goes
          yield* deploy;
          const next = yield* Fiber.join(behind);
          yield* TestBundler.bundle;
          yield* Tx.wait(next);
        }).pipe(quickly, Effect.provide(Mine()), provide);
        assert.deepStrictEqual(deploying(operations), [true, false]);
        assert.strictEqual(yield* Token(token).balanceOf(bob), 1n);
      }).pipe(Effect.provide(Manual)),
    );
  }

  /** Says as Rundler does that the account is there. */
  const asRundler = between(
    (request) => (method, params) =>
      Effect.mapError(request(method, params), (error) =>
        error._tag === "RpcError" && /AA10/.test(error.message)
          ? RpcError.fromWire({
              code: -32000,
              message: `precheck failed: sender ${bob} is an existing contract, but initCode is nonempty`,
            })
          : error,
      ),
  );

  for (const [name, firstNonceKey, said] of [
    ["the same nonce", 0n, between((request) => request)],
    ["a lane of its own", 9n, between((request) => request)],
    ["a lane of its own, as Rundler says it", 9n, asRundler],
  ] as const) {
    it.effect(`is signed again, once, when another program was there first, with ${name}`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        const There = SmartAccount.signer(SmartAccount.coinbase(), { firstNonceKey }).pipe(
          Layer.provide([Signer.privateKey(key(0)), TestBundler.layer()]),
        );
        const context = yield* Effect.context<Transport.Transport>();
        const { operations, provide } = recorded();
        const overtaken = between((request) => (method, params) => {
          if (method !== "eth_sendUserOperation" || operations.length > 1) {
            return request(method, params);
          }
          // it is signed, and on its way to the bundler
          return Effect.flatMap(Signer.address, (me) => Tx.send(giving(token, me, 1n))).pipe(
            Effect.provide(There),
            Effect.provideContext(context),
            Effect.orDie,
            Effect.andThen(request(method, params)),
          );
        });
        yield* Effect.gen(function* () {
          yield* Tx.send(giving(token, yield* funded));
        }).pipe(
          Effect.provide(Mine()),
          provide,
          overtaken,
          said,
          Effect.provide(TestBundler.layer()),
        );
        assert.deepStrictEqual(deploying(operations), [true, false]);
        assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
      }),
    );
  }

  it.effect("is waited for two minutes: the next one is then refused, and was not sent", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const first = yield* Tx.submit(giving(token, me));
        assert(first._tag === "Handle");
        const error = yield* Effect.flip(jump(Tx.submit(Token(token).mint(me, 1n))));
        assert(error._tag === "SignerError");
        assert.strictEqual(
          Option.getOrThrow(UserOperation.reasonOf(error)).reason._tag,
          "Deployment",
        );
        assert.strictEqual(
          error.message,
          `The account ${me} is not there yet: its first operation, ${first.id}, is still on its way after two minutes. This one was not sent. Wait for that one with Tx.wait, then send it again`,
        );
        assert.strictEqual(operations.length, 1);
        // the first one may still run, and the account is there for the next
        yield* TestBundler.bundle;
        const next = yield* Tx.submit(Token(token).transfer(bob, 1n));
        yield* TestBundler.bundle;
        yield* Effect.all([Tx.wait(first), Tx.wait(next)]);
      }).pipe(Effect.provide(Mine()), provide);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
    }).pipe(Effect.provide(Manual)),
  );

  /** A bundler that breaks at the first operation, and takes nothing, while `broken` says so. */
  const breaking = (broken: () => boolean) =>
    between(
      (request) => (method, params) =>
        method === "eth_sendUserOperation" && broken()
          ? Effect.fail(RpcError.fromWire({ code: -32603, message: "Internal error" }))
          : request(method, params),
    );

  for (const { whose, setup, App, isFirst } of newcomers) {
    it.effect(`of ${whose}, in doubt, is given again by the next send, which goes after it`, () =>
      Effect.gen(function* () {
        const token = yield* setup;
        const { operations, provide } = recorded();
        yield* Effect.gen(function* () {
          const me = yield* funded;
          // nobody has it, and nobody can say so
          const first = yield* Tx.submit(giving(token, me));
          yield* Tx.send(Token(token).transfer(bob, 1n));
          yield* Tx.wait(first);
        }).pipe(
          Effect.provide(App()),
          provide,
          breaking(() => operations.length === 1),
          Effect.provide(TestBundler.layer()),
        );
        const [first, again, next] = operations;
        assert.deepStrictEqual(again, first);
        assert.deepStrictEqual(operations.map(isFirst), [true, true, false]);
        assert.notStrictEqual(next!.nonce, first!.nonce);
        assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
      }),
    );
  }

  it.effect("that nobody has: the next one says that nobody can say, each time", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { given, operations, provide } = recorded();
      let broken = true;
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const first = yield* Tx.submit(giving(token, me));
        assert(first._tag === "Handle");
        const next = Tx.submit(Token(token).transfer(bob, 1n));
        for (const times of [2, 3]) {
          const error = yield* Effect.flip(jump(next));
          assert.strictEqual(
            error.message,
            `The account ${me} is not there yet, and nobody can say whether its first operation, ${first.id}, is on its way. This one waited two minutes for it, and was not sent`,
          );
          assert.strictEqual(operations.length, times);
        }
        // the bundler is itself again
        broken = false;
        const sent = yield* Effect.forkChild(next);
        yield* given(first);
        yield* TestBundler.bundle;
        const last = yield* Fiber.join(sent);
        yield* TestBundler.bundle;
        yield* Effect.all([Tx.wait(first), Tx.wait(last)]);
      }).pipe(
        Effect.provide(Mine()),
        provide,
        breaking(() => broken),
      );
      assert.deepStrictEqual(deploying(operations), [true, true, true, true, false]);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("goes again when a reorganization takes the account away: the same send does it", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const node = yield* Transport.Transport;
      const { operations, provide } = recorded();
      yield* Effect.gen(function* () {
        const me = yield* funded;
        yield* Tx.send(giving(token, me, 0n));
        yield* Tx.send(Token(token).mint(me, 1n));
        yield* node.request("anvil_rollback", [2]);
        assert.strictEqual(yield* node.request("eth_getCode", [me, "latest"]), "0x");
        yield* Effect.all([Tx.send(giving(token, me, 4n)), Tx.send(Token(token).mint(me, 1n))], {
          concurrency: "unbounded",
        });
      }).pipe(Effect.provide(Mine()), provide);
      // those the bundler refused, then one that deploys the account, and the other after it
      assert.deepStrictEqual(deploying(operations).slice(0, 2), [true, false]);
      assert.deepStrictEqual(deploying(operations).slice(-2), [true, false]);
      assert.strictEqual(deploying(operations).filter(Boolean).length, 2);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("when it is lost for good, runs no more once a signer built again sent another", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      const pay = (amount: bigint) =>
        Effect.flatMap(funded, (me) => Tx.submit(giving(token, me, amount)));
      const lost = yield* jump(pay(4n)).pipe(
        Effect.provide(Mine()),
        provide,
        between(
          (request) => (method, params) =>
            method === "eth_sendUserOperation" ? silence : request(method, params),
        ),
      );
      const [first] = operations;
      yield* Effect.gen(function* () {
        const pending = yield* pay(1n);
        yield* TestBundler.bundle;
        yield* Tx.wait(pending);
        // the one that was lost arrives after all
        const { transport } = yield* Bundler.Bundler;
        const late = yield* Effect.flip(
          transport.request("eth_sendUserOperation", [first, EntryPoint.v06.address] as never),
        );
        assert.include(late.message, "AA10");
        assert.strictEqual(operations.at(-1)!.nonce, first!.nonce);
        // it did not send the lost one, and proves it from what the handle holds
        const { status } = yield* Signer.Sender;
        assert(lost._tag === "Handle");
        assert.strictEqual((yield* status(lost))._tag, "Dropped");
      }).pipe(Effect.provide(Mine()), provide);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 1n);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("goes alone when it delegates the account of a key too", () =>
    Effect.gen(function* () {
      const { token, delegate } = yield* chain();
      const { operations, lookedFor, provide } = recorded();
      yield* Effect.gen(function* () {
        const me = yield* Signer.address;
        const mint = Tx.submit(Token(token).mint(bob, 1n));
        /** Two sends, the second before the first is in a block. */
        const both = Effect.gen(function* () {
          const before = operations.length;
          const first = yield* mint;
          assert(first._tag === "Handle");
          const second = yield* Effect.forkChild(mint);
          yield* lookedFor(first);
          assert.strictEqual(operations.length, before + 1);
          yield* TestBundler.bundle;
          const next = yield* Fiber.join(second);
          yield* TestBundler.bundle;
          yield* Effect.all([Tx.wait(first), Tx.wait(next)]);
        });
        yield* both;
        assert.deepStrictEqual(yield* Delegation.get(me), Option.some(delegate));
        // and again, once somebody took the code away
        yield* Delegation.revoke.pipe(Effect.provide(Signer.privateKey(key(0))));
        yield* both;
      }).pipe(Effect.provide(OfKey()), provide);
      assert.deepStrictEqual(delegating(operations), [true, false, true, false]);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("of a key, still runs when the key delegates by itself: it is not said dropped", () =>
    Effect.gen(function* () {
      const { token, delegate } = yield* chain();
      yield* Effect.gen(function* () {
        const me = yield* Signer.address;
        const first = yield* Tx.submit(giving(token, me));
        assert(first._tag === "Handle");
        yield* Delegation.set(delegate).pipe(Effect.provide(Signer.privateKey(key(0))));
        yield* Anvil.mine(20);
        const { status } = yield* Signer.Sender;
        assert.strictEqual((yield* status(first))._tag, "Pending");
        yield* bundled;
        yield* Tx.wait(first);
      }).pipe(Effect.provide(OfKey()));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect(
    "of a key, holds nobody once it is lost: the next one delegates, and both can run",
    () =>
      Effect.gen(function* () {
        const { token } = yield* chain();
        const { operations, provide } = recorded();
        const losing = between(
          (request) => (method, params) =>
            method === "eth_sendUserOperation" && operations.length === 1
              ? hashOf(params as ReadonlyArray<unknown>)
              : request(method, params),
        );
        yield* Effect.gen(function* () {
          const me = yield* Signer.address;
          const first = yield* Tx.submit(giving(token, me));
          const next = yield* jump(
            Effect.gen(function* () {
              assert.strictEqual((yield* Effect.flip(Tx.wait(first)))._tag, "TxLost");
              return yield* Tx.submit(giving(token, me, 1n));
            }),
          );
          yield* bundled;
          yield* Tx.wait(next);
          // the bundler is given the first one again: it runs beside the other, once
          yield* UserOperation.send(first);
          yield* bundled;
          yield* Tx.wait(first);
        }).pipe(Effect.provide(OfKey()), provide, losing);
        assert.deepStrictEqual(delegating(operations), [true, true, true]);
        assert.notStrictEqual(operations[1]!.nonce, operations[0]!.nonce);
        assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
      }).pipe(Effect.provide(Manual)),
  );
});
