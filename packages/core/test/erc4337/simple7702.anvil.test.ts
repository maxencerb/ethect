import { assert } from "@effect/vitest";
import { Effect, Layer, Option, Result } from "effect";
import { createPublicClient, http } from "viem";
import { toSimple7702SmartAccount } from "viem/account-abstraction";
import { privateKeyToAccount } from "viem/accounts";
import { anvil as viemAnvil } from "viem/chains";
import { recover } from "../../src/crypto/authorization.ts";
import { EntryPoint, Paymaster, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import { Delegation, type Hex, Signature, Signer, SignOnly, Tx } from "../../src/index.ts";
import { Anvil } from "../../src/rpc.ts";
import type { Authorization } from "../../src/rpc/shapes/chain/Authorization.ts";
import { AnvilNode, TestBundler } from "../../src/testing.ts";
import { InsufficientBalance, Token } from "../contract/definitions.ts";
import { accounts } from "../crypto/keys.ts";
import { basic } from "../fixtures/delegates.ts";
import { anvil } from "../harness/anvil.ts";
import { chain, usual } from "./delegated.ts";
import { between, bob, giving, key, recorded } from "./kit.ts";

const CHAIN = 31337;
const alice = accounts[0]!;

/** The account of a key, as the signer of a program. */
const Mine = (options?: SmartAccount.Simple7702Options) =>
  SmartAccount.signer(SmartAccount.simple7702(options)).pipe(
    Layer.provide(Signer.privateKey(key(0))),
  );

/** The same, with a bundler that sends each operation at once. */
const Bundled = Mine().pipe(Layer.provide(TestBundler.layer()));

/** A signer that signs messages and typed data, and no authorization. */
const Signs = SignOnly.make({
  address: alice.address,
  signMessage: (raw) => Effect.promise(() => alice.viem.signMessage({ message: { raw } })),
  signTypedData: (data) =>
    Effect.promise(() => alice.viem.signTypedData(data as never)) as Effect.Effect<Hex.Hex>,
});

/** The same account once it is delegated, for a signer that only signs. */
const Already = SmartAccount.signer(SmartAccount.simple7702Delegated()).pipe(
  Layer.provide([Signs, TestBundler.layer()]),
);

anvil("The account of a key that runs a contract, beside viem", (it) => {
  for (const version of ["0.8", "0.9"] as const) {
    it.effect(`${version}: the same calls and signatures`, () =>
      Effect.gen(function* () {
        const node = yield* AnvilNode.AnvilNode;
        const client = createPublicClient({ chain: viemAnvil, transport: http(node.httpUrl) });
        const theirs = yield* Effect.promise(() =>
          toSimple7702SmartAccount({
            client,
            owner: privateKeyToAccount(alice.hex),
            entryPoint: version,
          }),
        );
        const ours = yield* SmartAccount.simple7702({ version }).pipe(
          Effect.provide(Signer.privateKey(key(0))),
        );
        assert.deepStrictEqual(
          [ours.entryPoint.address, ours.delegation!.address],
          [usual[version].entryPoint.address, usual[version].delegate],
        );
        const unsigned = {
          sender: ours.address,
          nonce: 7n,
          callData: "0xdeadbeef",
          callGasLimit: 1n,
          verificationGasLimit: 2n,
          preVerificationGas: 3n,
          maxFeePerGas: 4n,
          maxPriorityFeePerGas: 5n,
        } as const;
        const eip7702Auth = yield* ours.delegation!.authorize({
          chainId: CHAIN,
          address: ours.delegation!.address,
          nonce: 2,
        });
        const first = { ...unsigned, factory: "0x7702", eip7702Auth } as const;
        const signed = Effect.fnUntraced(function* (operation: UserOperation.Unsigned) {
          const on = { entryPoint: ours.entryPoint, chainId: CHAIN };
          const hash = yield* UserOperation.hash(operation, on);
          return yield* ours.signUserOperation({ ...on, operation, hash });
        });
        const authorization = {
          address: ours.delegation!.address,
          chainId: CHAIN,
          nonce: 2,
          r: `0x${"00".repeat(32)}`,
          s: `0x${"00".repeat(32)}`,
          yParity: 0,
        } as const;
        const calls = [
          { to: bob, value: 1n, data: "0x" },
          { to: accounts[1]!.address, value: 0n, data: "0xdeadbeef" },
        ] as const;
        assert.deepStrictEqual(
          [
            ours.address,
            ours.stubSignature,
            yield* ours.encodeCalls(calls.slice(0, 1)),
            yield* ours.encodeCalls(calls),
            yield* signed(unsigned),
            yield* signed(first),
            yield* ours.signMessage("0x68656c6c6f", CHAIN),
          ],
          yield* Effect.promise(async () => [
            (await theirs.getAddress()).toLowerCase(),
            await theirs.getStubSignature(),
            await theirs.encodeCalls(calls.slice(0, 1)),
            await theirs.encodeCalls(calls),
            await theirs.signUserOperation({ ...unsigned, signature: "0x" }),
            await theirs.signUserOperation({
              ...unsigned,
              factory: "0x7702",
              factoryData: "0x",
              authorization,
              signature: "0x",
            }),
            await theirs.signMessage({ message: "hello" }),
          ]),
        );
        // one call alone is refused in the words of several
        const lone = yield* Effect.flip(ours.encodeCalls([{ data: "0x00", value: 0n } as never]));
        assert.match(lone.message, /^calls\[0\] deploys a contract/);
      }),
    );
  }
});

anvil("The account of a key that runs a contract", (it) => {
  for (const version of ["0.8", "0.9"] as const) {
    it.effect(`${version}: its first operation delegates it, and the next ones do not`, () =>
      Effect.gen(function* () {
        const { token, delegate } = yield* chain(version);
        const { operations, provide } = recorded();
        yield* Effect.gen(function* () {
          const me = yield* Signer.address;
          assert.strictEqual(me, alice.address);
          assert.deepStrictEqual(yield* Delegation.get(me), Option.none());
          yield* Tx.send(giving(token, me));
          assert.deepStrictEqual(yield* Delegation.get(me), Option.some(delegate));
          yield* Tx.send({ to: token, data: Token.transfer(bob, 1n) });
        }).pipe(Effect.provide(Mine({ version })), provide, Effect.provide(TestBundler.layer()));
        assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
        assert.deepStrictEqual(
          operations.map(({ factory, eip7702Auth }) => [factory, eip7702Auth !== undefined]),
          [
            [`0x7702${"00".repeat(18)}`, true],
            [undefined, false],
          ],
        );
      }),
    );
  }

  it.effect(
    "gives its authorization with the operation it signs, and shows it to nobody before",
    () =>
      Effect.gen(function* () {
        const { token, delegate } = yield* chain("0.9");
        const seen: Array<readonly [string, Authorization | undefined]> = [];
        /** What a paymaster is shown. It pays nothing: the account does. */
        const Shown = Layer.succeed(Paymaster.Paymaster)({
          stub: ({ operation }) => {
            seen.push(["the paymaster", operation.eip7702Auth]);
            return Effect.fail(
              new UserOperation.Refused({ reason: { _tag: "Paymaster" }, message: "No" }),
            );
          },
          data: () => Effect.die("never asked"),
        });
        const shown = between((request) => (method, params) => {
          const [operation] = params as readonly [{ readonly eip7702Auth?: unknown }];
          if (method.endsWith("UserOperationGas") || method === "eth_sendUserOperation") {
            seen.push([method, operation.eip7702Auth as never]);
          }
          return request(method, params);
        });
        const calls = giving(token, alice.address);
        yield* Effect.gen(function* () {
          const account = yield* SmartAccount.simple7702({ version: "0.9" });
          yield* Effect.flip(Effect.provide(UserOperation.prepareSponsored(account, calls), Shown));
          yield* Tx.send(calls).pipe(Effect.provide(Mine({ version: "0.9" })));
        }).pipe(shown, Effect.provide([Signer.privateKey(key(0)), TestBundler.layer()]));
        // the numbers are hex on the wire
        const isHers = ({ chainId, nonce, yParity, ...rest }: Authorization) =>
          Result.getOrUndefined(
            recover({
              ...rest,
              chainId: BigInt(chainId),
              nonce: BigInt(nonce),
              yParity: Number(yParity) as 0 | 1,
            }),
          ) === alice.address;
        assert.deepStrictEqual(
          seen.map(([who, authorization]) => [who, isHers(authorization!)]),
          [
            ["the paymaster", false],
            ["eth_estimateUserOperationGas", false],
            ["eth_sendUserOperation", true],
          ],
        );
        assert.deepStrictEqual(yield* Delegation.get(alice.address), Option.some(delegate));
      }),
  );

  it.effect(
    "signs typed data for any chain, delegated or not: its signature is that of the key",
    () =>
      Effect.gen(function* () {
        const { token } = yield* chain();
        const data = {
          domain: { name: "Exchange", chainId: 1337 },
          types: { Order: [{ name: "amount", type: "uint256" }] },
          primaryType: "Order",
          message: { amount: 1n },
        } as const;
        const theirs = yield* Effect.promise(() => alice.viem.signTypedData(data));
        const signed = Signer.signTypedData(data);
        assert.strictEqual(yield* Effect.provide(signed, Bundled), theirs);
        yield* Effect.provide(Tx.send(giving(token, alice.address)), Bundled);
        assert.strictEqual(yield* Effect.provide(signed, Already), theirs);
      }),
  );

  it.effect("delegates again when somebody revoked it", () =>
    Effect.gen(function* () {
      const { token, delegate } = yield* chain();
      yield* Effect.gen(function* () {
        const me = yield* Signer.address;
        yield* Tx.send(giving(token, me));
        yield* Delegation.revoke.pipe(Effect.provide(Signer.privateKey(key(0))));
        assert.deepStrictEqual(yield* Delegation.get(me), Option.none());
        yield* Tx.send(giving(token, me));
        assert.deepStrictEqual(yield* Delegation.get(me), Option.some(delegate));
      }).pipe(Effect.provide(Bundled));
    }),
  );

  it.effect("leaves an account that runs another contract as it is, and signs nothing", () =>
    Effect.gen(function* () {
      const { token } = yield* chain();
      yield* Anvil.setCode(basic.address, basic.code);
      yield* Delegation.set(basic.address).pipe(Effect.provide(Signer.privateKey(key(0))));
      const error = yield* Tx.send({ to: token, data: Token.transfer(bob, 1n) }).pipe(
        Effect.provide(Bundled),
        Effect.flip,
      );
      assert(error._tag === "SignerError");
      assert.strictEqual(
        error.message,
        `The account ${alice.address} delegates to ${basic.address} already, and not to ${Delegation.simple7702.address}: it is left as it is, since it may hold state and owners of its own. Delegation.set replaces it`,
      );
      assert.strictEqual(
        Option.getOrThrow(UserOperation.reasonOf(error)).reason._tag,
        "Deployment",
      );
      assert.deepStrictEqual(yield* Delegation.get(alice.address), Option.some(basic.address));
    }),
  );

  it.effect("signs as its key does, before and after", () =>
    Effect.gen(function* () {
      const { token } = yield* chain();
      yield* Effect.gen(function* () {
        const me = yield* Signer.address;
        const signature = yield* Signer.signMessage("hello");
        const verified = Signature.verifyMessage({ address: me, message: "hello", signature });
        assert.isTrue(yield* verified);
        yield* Tx.send(giving(token, me));
        assert.isTrue(yield* verified);
      }).pipe(Effect.provide(Bundled));
    }),
  );

  it.effect("says which of its calls reverted, at the estimate and in a block", () =>
    Effect.gen(function* () {
      const { token } = yield* chain();
      yield* Effect.gen(function* () {
        const me = yield* Signer.address;
        const gives = (amount: bigint) => [
          Token(token).mint(me, 1n),
          Token(token).transfer(bob, amount),
        ];
        const early = yield* Effect.flip(Tx.send(gives(2n)));
        assert(early._tag === "TxReverted");
        assert.deepStrictEqual(
          [early.call, early.reason, early.receipts.length],
          [1, new InsufficientBalance({ sender: me, balance: 1n, needed: 2n }), 0],
        );
        // each could be done alone: the first of the two leaves too little for the other
        yield* Token(token).mint(me, 10n).pipe(Tx.submit);
        yield* TestBundler.bundle;
        const [one, two] = [yield* Tx.submit(gives(11n)), yield* Tx.submit(gives(11n))];
        yield* TestBundler.bundle;
        yield* Tx.wait(one);
        const late = yield* Effect.flip(Tx.wait(two, { errors: [InsufficientBalance] }));
        assert(late._tag === "TxReverted");
        assert.deepStrictEqual(
          [late.call, late.reason, late.receipts.length],
          [1, new InsufficientBalance({ sender: me, balance: 1n, needed: 11n }), 1],
        );
      }).pipe(Effect.provide(Mine().pipe(Layer.provideMerge(TestBundler.layer({ manual: true })))));
    }),
  );

  it.effect("once delegated, is run by a signer that signs no authorization", () =>
    Effect.gen(function* () {
      const { token, delegate } = yield* chain();
      const transfer = Tx.send({ to: token, data: Token.mint(bob, 1n) }).pipe(
        Effect.provide(Already),
      );
      const early = yield* Effect.flip(transfer);
      assert.strictEqual(
        early.message.split(" (")[0],
        `The account ${alice.address} is not on Anvil, and nothing in the operation deploys it`,
      );
      yield* Delegation.set(delegate).pipe(Effect.provide(Signer.privateKey(key(0))));
      yield* transfer;
      assert.strictEqual(yield* Token(token).balanceOf(bob), 1n);
    }),
  );

  it.effect("delegates to nothing else as it sends, and carries no authorization of others", () =>
    Effect.gen(function* () {
      yield* chain();
      yield* Anvil.setCode(basic.address, basic.code);
      const call = Tx.send({ to: bob });
      const Both = Layer.merge(Signer.privateKey(key(0)), Bundled);
      const [one, two] = yield* Effect.all([
        Effect.flip(call.pipe(Tx.delegate(basic.address))),
        Effect.flip(call.pipe(Tx.fields({ authorizationList: [] }))),
      ]).pipe(Effect.provide(Both));
      assert(one._tag === "TxUnsupported" && two._tag === "TxUnsupported");
      assert.deepStrictEqual([one.reason._tag, two.reason._tag], ["Signing", "Signing"]);
    }),
  );

  it.effect("is its own bundler, with the authorization in the transaction", () =>
    Effect.gen(function* () {
      const { token, delegate } = yield* chain();
      yield* Effect.gen(function* () {
        const account = yield* SmartAccount.simple7702();
        const operation = yield* UserOperation.prepare(account, giving(token, account.address));
        const signed = yield* UserOperation.sign(account, operation);
        // carol pays for the transaction, and is given what the operation pays
        const beneficiary = accounts[1]!.address;
        yield* EntryPoint.handleOps({
          entryPoint: account.entryPoint,
          operations: [signed],
          beneficiary,
        }).pipe(
          Tx.send,
          Tx.fields({ authorizationList: [signed.eip7702Auth!] }),
          Effect.provide(Signer.privateKey(key(1))),
        );
        assert.deepStrictEqual(yield* Delegation.get(account.address), Option.some(delegate));
      }).pipe(Effect.provide([Signer.privateKey(key(0)), TestBundler.layer()]));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }),
  );
});
