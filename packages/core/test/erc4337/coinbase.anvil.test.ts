import { assert, vi } from "@effect/vitest";
import { Effect, Fiber, Layer, Struct } from "effect";
import { createPublicClient, http } from "viem";
import { toCoinbaseSmartAccount } from "viem/account-abstraction";
import { anvil as viemAnvil } from "viem/chains";
import { type Bundler, Passkey, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import {
  type _,
  Abi,
  Contract,
  Fn,
  RpcError,
  Signature,
  Signer,
  type Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode, TestBundler, TestPasskey } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import { accounts } from "../crypto/keys.ts";
import { anvil } from "../harness/anvil.ts";
import { glamsterdam } from "../harness/glamsterdam.ts";
import { programs } from "../harness/page.ts";
import { eventually } from "../tx/kit.ts";
import {
  between,
  bob,
  bundled,
  ether,
  funded,
  giving,
  key,
  Mine,
  Owned,
  recorded,
  setup,
} from "./kit.ts";

const [alice, carol] = [accounts[0]!, accounts[1]!];
const CHAIN = 31337;

/** viem writes the address of an owner as it was given: with its checksum. */
const lowercase = (hex: string) => hex.toLowerCase();

const AddOwner = Contract.make({
  addOwnerAddress: Fn.nonpayable<[owner: _]>()("addOwnerAddress", { inputs: [Abi.address] }),
});

const mail = {
  domain: { name: "Mail", version: "1", chainId: CHAIN },
  types: { Mail: [{ name: "contents", type: "string" }] },
  primaryType: "Mail",
  message: { contents: "hello" },
} as const;

anvil("Coinbase Smart Wallet, asked to sign for another chain", (it) => {
  it.effect("refuses before its owner is asked: no contract there would take the signature", () =>
    Effect.gen(function* () {
      yield* setup;
      const asked: Array<string> = [];
      const passkeys = TestPasskey.layer({ approve: ({ kind }) => asked.push(kind) > 0 });
      yield* Effect.gen(function* () {
        const account = SmartAccount.coinbasePasskey(yield* Passkey.create({ name: "Ada" }));
        const { address } = yield* account;
        const Ada = SmartAccount.signer(account).pipe(Layer.provide(TestBundler.layer()));
        const elsewhere = { ...mail, domain: { ...mail.domain, chainId: 8453 } };
        for (const chainId of [8453, 8453n, "0x2105"]) {
          const data = { ...elsewhere, domain: { ...mail.domain, chainId } };
          const error = yield* Effect.flip(Signer.signTypedData(data).pipe(Effect.provide(Ada)));
          assert.deepInclude(error, { _tag: "SignerError", reason: { _tag: "ChainMismatch" } });
          assert.include(error.message, "for chain 8453");
          assert.include(error.message, `on chain ${CHAIN}`);
        }
        assert.deepStrictEqual(asked, ["create"]);
        // the account still gives it to who asks it for that chain, and it is good there alone
        const { signTypedData } = yield* account;
        const claim = {
          address,
          data: elsewhere,
          signature: yield* signTypedData(elsewhere, 8453),
        };
        const { factory, factoryData } = (yield* account).deployment!;
        yield* Eth.sendTransactionSync({ from: bob, to: factory, data: factoryData });
        assert.isFalse(yield* Signature.verifyTypedData(claim));
        yield* Anvil.setChainId(8453);
        assert.isTrue(yield* Signature.verifyTypedData(claim));
        // the same for the account once it is there, given by its address
        const There = SmartAccount.signer(
          Effect.map(account, (whole) => Struct.omit(whole, ["deployment"])),
        ).pipe(Layer.provide(TestBundler.layer()));
        yield* Anvil.setChainId(CHAIN);
        const there = yield* Effect.flip(
          Signer.signTypedData(elsewhere).pipe(Effect.provide(There)),
        );
        assert.deepInclude(there, { _tag: "SignerError", reason: { _tag: "ChainMismatch" } });
        // one with no chain in its domain is for whichever chain the account is on
        const anywhere = { ...mail, domain: { name: "Mail" } };
        const signature = yield* Signer.signTypedData(anywhere).pipe(Effect.provide(Ada));
        assert.isTrue(yield* Signature.verifyTypedData({ address, data: anywhere, signature }));
      }).pipe(Effect.provide(passkeys));
    }),
  );
});

anvil("Coinbase Smart Wallet, beside viem", (it) => {
  for (const version of ["1", "1.1"] as const) {
    it.effect(`version ${version}: the same address, calls and signatures`, () =>
      Effect.gen(function* () {
        yield* setup;
        const node = yield* AnvilNode.AnvilNode;
        const client = createPublicClient({ chain: viemAnvil, transport: http(node.httpUrl) });
        const owners = [carol.address, alice.address];
        const theirs = yield* Effect.promise(() =>
          toCoinbaseSmartAccount({
            client,
            owners: [carol.address, alice.viem],
            ownerIndex: 1,
            nonce: 3n,
            version,
          }),
        );
        const ours = yield* SmartAccount.coinbase({ owners, nonce: 3n, version }).pipe(
          Effect.provide(Signer.privateKey(key(0))),
        );
        const on = { entryPoint: ours.entryPoint, chainId: CHAIN };
        // the forms of an operation have tests of their own: this one deploys nothing
        const unsigned: UserOperation.Unsigned = {
          sender: ours.address,
          nonce: 7n,
          callData: "0xdeadbeef",
          callGasLimit: 1n,
          verificationGasLimit: 2n,
          preVerificationGas: 3n,
          maxFeePerGas: 4n,
          maxPriorityFeePerGas: 5n,
        };
        const calls = [
          { to: bob, value: 1n, data: "0x" },
          { to: carol.address, value: 0n, data: "0xdeadbeef" },
        ] as const;

        // viem asks the factory for it
        assert.strictEqual(
          ours.address,
          lowercase(yield* Effect.promise(() => theirs.getAddress())),
        );
        assert.deepStrictEqual(
          [
            ours.deployment!.factoryData,
            ours.stubSignature,
            yield* ours.encodeCalls(calls.slice(0, 1)),
            yield* ours.encodeCalls(calls),
            yield* ours.signUserOperation({
              ...on,
              operation: unsigned,
              hash: yield* UserOperation.hash(unsigned, on),
            }),
          ],
          yield* Effect.promise(async () => [
            lowercase((await theirs.getFactoryArgs()).factoryData!),
            await theirs.getStubSignature(),
            await theirs.encodeCalls(calls.slice(0, 1)),
            await theirs.encodeCalls(calls),
            await theirs.signUserOperation({ ...unsigned, signature: "0x" }),
          ]),
        );
        // viem wraps them for an account that is not there, as the signer does
        const signed = yield* Effect.all([
          Signer.signMessage("hello"),
          Signer.signTypedData(mail),
        ]).pipe(Effect.provide(Owned(0, { owners, nonce: 3n, version })));
        assert.deepStrictEqual(
          signed,
          yield* Effect.promise(() =>
            Promise.all([theirs.signMessage({ message: "hello" }), theirs.signTypedData(mail)]),
          ).pipe(Effect.map((all) => all.map(lowercase))),
        );
      }),
    );
  }
});

anvil("Coinbase Smart Wallet, owned by a key", (it) => {
  it.effect("is deployed by its first operation, and by no other", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      yield* Effect.gen(function* () {
        const me = yield* funded;
        assert.strictEqual(yield* Eth.getCode(me), "0x");
        yield* Tx.send(giving(token, me));
        const code = yield* Eth.getCode(me);
        assert.notStrictEqual(code, "0x");
        // one call goes out as one, and the account is left as it is
        yield* Tx.send({ to: token, data: Token.transfer(bob, 1n) });
        assert.strictEqual(yield* Eth.getCode(me), code);
      }).pipe(Effect.provide(Owned()));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
    }),
  );

  it.effect("signs for a contract that asks it, deployed or not", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const verified = Effect.gen(function* () {
          const message = yield* Signer.signMessage("hello");
          const typed = yield* Signer.signTypedData(mail);
          assert.deepStrictEqual(
            [
              yield* Signature.verifyMessage({ address: me, message: "hello", signature: message }),
              yield* Signature.verifyMessage({ address: me, message: "bye", signature: message }),
              yield* Signature.verifyTypedData({ address: me, data: mail, signature: typed }),
            ],
            [true, false, true],
          );
          return message;
        });
        const before = yield* verified;
        yield* Tx.send(giving(token, me));
        const after = yield* verified;
        assert.isTrue(before.endsWith("6492".repeat(16)));
        assert.isFalse(after.endsWith("6492".repeat(16)));
      }).pipe(Effect.provide(Owned()));
    }),
  );

  it.effect("is run by any of its owners, one added later included", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const owners = [alice.address, carol.address];
      const first = Owned(0, { owners });
      const me = yield* Effect.gen(function* () {
        const me = yield* funded;
        yield* Tx.send([
          ...giving(token, me, 1n),
          // the third owner is added by the account itself
          { to: me, data: AddOwner.addOwnerAddress(accounts[2]!.address) },
        ]);
        return me;
      }).pipe(Effect.provide(first));
      const give = Effect.gen(function* () {
        assert.strictEqual(yield* Signer.address, me);
        yield* Tx.send({ to: token, data: Token.transfer(bob, 1n) });
      });
      yield* Effect.provide(give, Owned(1, { owners }));
      yield* Effect.provide(give, Owned(2, { existing: { address: me, ownerIndex: 2 } }));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 3n);
    }),
  );
});

anvil("A second passkey, added as the page of the account says", (it) => {
  it.effect("opens the account of the first one", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { addPasskey } = yield* programs<{
        readonly addPasskey: (
          passkey: Passkey.Credential,
        ) => Effect.Effect<
          NonNullable<SmartAccount.CoinbaseOptions["existing"]>,
          unknown,
          Signer.Signer | Signer.Sender | Transport.Transport
        >;
      }>("reference/erc4337/smart-account/coinbase", ["add-passkey.ts"]);
      yield* Effect.gen(function* () {
        const one = yield* Passkey.create({ name: "Ada" });
        const two = yield* Passkey.create({ name: "Ada, on her laptop" });
        const by = (passkey: Passkey.Credential, options?: SmartAccount.CoinbaseOptions) =>
          SmartAccount.signer(SmartAccount.coinbasePasskey(passkey, options)).pipe(
            Layer.provide(TestBundler.layer()),
          );
        const existing = yield* Effect.gen(function* () {
          const me = yield* funded;
          // the account is not there: the operation that adds the second passkey creates it
          assert.strictEqual(yield* Eth.getCode(me), "0x");
          const existing = yield* addPasskey(two);
          assert.deepStrictEqual(existing, { address: me, ownerIndex: 1 });
          // and it is there for a third one
          const three = yield* addPasskey(yield* Passkey.create({ name: "Ada, on her tablet" }));
          assert.strictEqual(three.ownerIndex, 2);
          yield* Tx.send(giving(token, me, 1n));
          return existing;
        }).pipe(Effect.provide(by(one)));
        yield* Effect.gen(function* () {
          assert.strictEqual(yield* Signer.address, existing.address);
          yield* Tx.send({ to: token, data: Token.transfer(bob, 1n) });
        }).pipe(Effect.provide(by(two, { existing })));
      }).pipe(Effect.provide(TestPasskey.layer()));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 2n);
    }).pipe(Effect.scoped),
  );
});

anvil("An operation sent by hand, as the page of its steps says", (it) => {
  it.effect("is stored, sent and waited for, and again when the page is opened again", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      let stored: string | null = null;
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          vi.stubGlobal("localStorage", {
            getItem: () => stored,
            setItem: (_: string, text: string) => void (stored = text),
          }),
        ),
        () => Effect.sync(() => vi.unstubAllGlobals()),
      );
      type Receipts = Effect.Effect<
        ReadonlyArray<Tx.Receipt>,
        unknown,
        Bundler.Bundler | Signer.Sender | Transport.Transport
      >;
      const { confirm, resume } = yield* programs<{
        readonly confirm: (
          account: SmartAccount.SmartAccount,
          operation: UserOperation.Unsigned,
        ) => Receipts;
        readonly resume: Receipts;
      }>(
        "reference/erc4337/user-operation/prepare",
        ["deposit.ts"],
        `export { anvil as base } from "../../../src/chains.ts";`,
      );
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* resume, []);
        const account = yield* SmartAccount.coinbase();
        yield* Anvil.setBalance(account.address, ether);
        const operation = yield* UserOperation.prepare(account, giving(token, account.address));
        const receipts = yield* confirm(account, operation);
        assert.deepStrictEqual(
          receipts.map(({ status }) => status),
          ["success"],
        );
        assert.deepStrictEqual(yield* resume, receipts);
      }).pipe(
        Effect.provide(Mine()),
        Effect.provide([Signer.privateKey(key(0)), TestBundler.layer()]),
      );
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);

      // closed while a bundler has it, which sets aside what it costs, and cannot take it twice
      const { given, operations, provide } = recorded();
      yield* Effect.gen(function* () {
        const account = yield* SmartAccount.coinbase();
        yield* Anvil.setBalance(account.address, ether);
        const operation = yield* UserOperation.prepare(account, giving(token, account.address));
        const { entryPoint } = account;
        const sent = yield* UserOperation.pending(yield* UserOperation.sign(account, operation), {
          entryPoint,
          chainId: CHAIN,
        });
        const closed = yield* Effect.forkChild(confirm(account, operation));
        yield* given(sent);
        yield* Fiber.interrupt(closed);

        let refused = false;
        const full = between((request) => (method, params) => {
          if (method !== "eth_sendUserOperation") return request(method, params);
          refused = true;
          return Effect.fail(
            RpcError.fromWire({ code: -32500, message: "AA21 didn't pay prefund" }),
          );
        });
        const reopened = yield* Effect.forkChild(resume.pipe(full));
        yield* eventually(() => refused);
        yield* bundled;
        assert.deepStrictEqual(
          (yield* Fiber.join(reopened)).map(({ status }) => status),
          ["success"],
        );
        assert.lengthOf(operations, 1);
      }).pipe(
        Effect.provide(Mine(1)),
        provide,
        Effect.provide([Signer.privateKey(key(1)), TestBundler.layer({ manual: true })]),
      );
      assert.strictEqual(yield* Token(token).balanceOf(bob), 8n);
    }).pipe(Effect.scoped),
  );
});

// A chain that has no precompile for the curve: the check of a signature costs the most there.
const PRAGUE = { args: ["--hardfork", "prague"] };
// The entry point is published there, which takes more than a block of anvil has.
const ROOMY = { args: [...glamsterdam.args!, "--gas-limit", "200000000"] };

for (const [when, options] of [
  ["", PRAGUE],
  [", since Glamsterdam", ROOMY],
] as const) {
  anvil(
    `Coinbase Smart Wallet, owned by a passkey${when}`,
    (it) => {
      it.effect("is deployed, sends and signs", () =>
        Effect.gen(function* () {
          const { token } = yield* setup;
          yield* Effect.gen(function* () {
            const credential = yield* Passkey.create({ name: "Vault" });
            const Mine = SmartAccount.signer(SmartAccount.coinbasePasskey(credential)).pipe(
              Layer.provide(TestBundler.layer()),
            );
            yield* Effect.gen(function* () {
              const me = yield* funded;
              const before = yield* Signer.signMessage("hello");
              assert.isTrue(
                yield* Signature.verifyMessage({
                  address: me,
                  message: "hello",
                  signature: before,
                }),
              );
              yield* Tx.send(giving(token, me));
              yield* Tx.send({ to: token, data: Token.transfer(bob, 1n) });
              const after = yield* Signer.signMessage("hello");
              assert.isTrue(
                yield* Signature.verifyMessage({ address: me, message: "hello", signature: after }),
              );
            }).pipe(Effect.provide(Mine));
            assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
          }).pipe(Effect.provide(TestPasskey.layer()));
        }),
      );
    },
    options,
  );
}
