import { assert } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { EntryPoint, type Paymaster, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import { Signer, Tx } from "../../src/index.ts";
import { Eth, Evm } from "../../src/rpc.ts";
import { TestBundler, TestPaymaster } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { bob, ether, giving, key, setup } from "../erc4337/kit.ts";
import { deploySimple, simple } from "../erc4337/simple.ts";

const Keys = Layer.merge(TestBundler.layer(), Signer.privateKey(key(0)));

/** The Coinbase account of a key, which holds nothing, and what the test says of paying for it. */
const Sponsored = (options?: TestPaymaster.Options) =>
  SmartAccount.sponsored(SmartAccount.coinbase()).pipe(
    Layer.provide([Keys, TestPaymaster.layer(options)]),
  );

/** The account never had ether: somebody else paid. */
const paidFor = Effect.gen(function* () {
  assert.strictEqual(yield* Eth.getBalance(yield* Signer.address), 0n);
});

anvil("TestPaymaster", (it) => {
  it.effect("pays for the operations of an account that holds nothing", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const asked: Array<Paymaster.Request> = [];
      const approve = (request: Paymaster.Request) => asked.push(request) > 0;
      yield* Effect.gen(function* () {
        const me = yield* Signer.address;
        yield* Tx.send(giving(token, me));
        const mint = Token(token).mint(bob, 1n);
        yield* Effect.all([Tx.send(mint), Tx.send(mint)], { concurrency: "unbounded" });
        yield* paidFor;
        // its own log, and that of the operation
        assert.lengthOf((yield* Tx.send(mint)).logs, 2);
        // once for each operation
        assert.deepStrictEqual(
          asked.map(({ operation, entryPoint }) => [operation.sender, entryPoint.version]),
          Array(4).fill([me, "0.6"]),
        );
      }).pipe(Effect.provide(Sponsored({ approve })));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 7n);
    }),
  );

  for (const version of ["0.7", "0.8", "0.9"] as const) {
    it.effect(`and at entry point ${version}`, () =>
      Effect.gen(function* () {
        const deployed = yield* deploySimple(version);
        const token = yield* deploy(TokenCode);
        yield* Effect.gen(function* () {
          yield* Tx.send(giving(token, yield* Signer.address));
          yield* paidFor;
        }).pipe(
          Effect.provide(
            SmartAccount.sponsored(simple(deployed)).pipe(
              Layer.provide([Keys, TestPaymaster.layer()]),
            ),
          ),
        );
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      }),
    );
  }

  it.effect("refuses what the test refuses, as a service does, and nothing is sent", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      let isOpen = false;
      yield* Effect.gen(function* () {
        const pay = giving(token, yield* Signer.address);
        const error = yield* Effect.flip(Tx.send(pay));
        assert(error._tag === "SignerError");
        const { reason, message } = Option.getOrThrow(UserOperation.reasonOf(error));
        assert.strictEqual(reason._tag, "Paymaster");
        assert.strictEqual(
          message,
          "The paymaster does not pay for the operation: the test said no",
        );
        assert.strictEqual(yield* Token(token).balanceOf(bob), 0n);
        isOpen = true;
        yield* Tx.send(pay);
      }).pipe(Effect.provide(Sponsored({ approve: () => isOpen })));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }),
  );

  it.effect("leaves its ether once, and again when the chain is set back", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const mint = Token(token).mint(bob, 1n);
      const { balanceOf } = EntryPoint.Contract(EntryPoint.v06.address);
      const Mine = SmartAccount.sponsored(SmartAccount.coinbase());
      const before = yield* Evm.snapshot();
      yield* Effect.all([Tx.send(mint), Tx.send(mint), Tx.send(mint)], {
        concurrency: "unbounded",
      }).pipe(Effect.provide(Mine));
      const { paymaster } = yield* UserOperation.prepareSponsored(yield* SmartAccount.coinbase(), [
        mint,
      ]);
      const left = yield* balanceOf(paymaster!);
      assert.isTrue(left > 9n * ether && left < 10n * ether);
      yield* Evm.revert(before);
      assert.strictEqual(yield* balanceOf(paymaster!), 0n);
      yield* Tx.send(mint).pipe(Effect.provide(Mine));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 1n);
    }).pipe(Effect.provide([Keys, TestPaymaster.layer()])),
  );
});
