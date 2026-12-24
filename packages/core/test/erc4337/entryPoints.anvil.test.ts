import { assert } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Bundler, EntryPoint, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import { Signer, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestBundler } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { arrived, between, bob, ether, funded, giving, key } from "./kit.ts";
import { deploySimple, simple, type Version } from "./simple.ts";

const usual = { "0.7": EntryPoint.v07, "0.8": EntryPoint.v08 };

anvil("An account of one's own, on each entry point", (it) => {
  for (const version of ["0.7", "0.8", "0.9"] as ReadonlyArray<Version>) {
    it.effect(`${version}: is deployed, and runs its calls`, () =>
      Effect.gen(function* () {
        const deployed = yield* deploySimple(version);
        // the release candidate of 0.9 is not the contract that was deployed since
        if (version !== "0.9") assert.deepStrictEqual(deployed.entryPoint, usual[version]);
        const token = yield* deploy(TokenCode);
        const Mine = SmartAccount.signer(simple(deployed)).pipe(
          Layer.provide([TestBundler.layer(), Signer.privateKey(key(0))]),
        );
        yield* Effect.gen(function* () {
          const me = yield* funded;
          // two transfers, and the event of the entry point
          const receipts = yield* Tx.send(giving(token, me));
          assert.deepStrictEqual(
            receipts.map(({ status, logs }) => [status, logs.length]),
            [["success", 3]],
          );
          yield* Tx.send({ to: token, data: Token.transfer(bob, 1n) });
          assert.notStrictEqual(yield* Eth.getCode(me), "0x");
        }).pipe(Effect.provide(Mine));
        assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
      }),
    );
  }

  it.effect("by hand: prepared, signed, sent, and run by a program that is its own bundler", () =>
    Effect.gen(function* () {
      const deployed = yield* deploySimple("0.8");
      const token = yield* deploy(TokenCode);
      yield* Effect.gen(function* () {
        const account = yield* simple(deployed);
        const beneficiary = yield* Signer.address;
        // it pays from what it left in the entry point, and holds nothing
        yield* EntryPoint.Contract(deployed.entryPoint.address)
          .depositTo(account.address)
          .pipe(Tx.value(ether), Tx.send);
        const signed = (nonceKey: bigint) =>
          UserOperation.prepare(account, giving(token, account.address, 1n), { nonceKey }).pipe(
            Effect.flatMap((operation) => UserOperation.sign(account, operation)),
          );
        const first = yield* signed(0n);
        const hash = yield* UserOperation.send(deployed.entryPoint, first);
        const { chainId } = yield* Bundler.Bundler;
        assert.strictEqual(
          hash,
          yield* UserOperation.hash(first, { entryPoint: deployed.entryPoint, chainId }),
        );
        yield* arrived(token, 1n);
        const operations = [yield* signed(0n), yield* signed(7n)];
        assert.deepStrictEqual(
          operations.map(({ nonce, factory }) => [nonce, factory]),
          [
            [1n, undefined],
            [7n << 64n, undefined],
          ],
        );
        const receipt = yield* Tx.send(
          EntryPoint.handleOps({ entryPoint: deployed.entryPoint, operations, beneficiary }),
        );
        const hashes = yield* Effect.forEach(operations, (operation) =>
          UserOperation.hash(operation, { entryPoint: deployed.entryPoint, chainId }),
        );
        assert.deepStrictEqual(
          hashes.map(
            (hash) =>
              UserOperation.logs(receipt, { entryPoint: deployed.entryPoint, hash }).filter(
                ({ address }) => address === token,
              ).length,
          ),
          [2, 2],
        );
      }).pipe(Effect.provide([TestBundler.layer(), Signer.privateKey(key(0))]));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 3n);
    }),
  );

  it.effect("the bundler is not asked for what is given, and estimates the rest", () =>
    Effect.gen(function* () {
      const deployed = yield* deploySimple("0.8");
      const asked: Array<string> = [];
      const provide = between((request) => (method, params) => {
        asked.push(method);
        return request(method, params);
      });
      yield* Effect.gen(function* () {
        const account = yield* simple(deployed);
        const fees = { maxFeePerGas: 9n, maxPriorityFeePerGas: 3n };
        const gas = { callGasLimit: 1n, verificationGasLimit: 2n, preVerificationGas: 3n };
        const calls = [{ to: bob, value: 1n }];
        const whole = yield* UserOperation.prepare(account, calls, { fees, gas });
        assert.deepStrictEqual(asked, []);
        const { callGasLimit, verificationGasLimit, preVerificationGas, ...rest } = whole;
        assert.deepStrictEqual({ callGasLimit, verificationGasLimit, preVerificationGas }, gas);
        assert.deepStrictEqual([rest.maxFeePerGas, rest.maxPriorityFeePerGas], [9n, 3n]);
        yield* Anvil.setBalance(account.address, ether);
        const part = yield* UserOperation.prepare(account, calls, {
          fees,
          gas: { callGasLimit: 77_777n },
        });
        assert.deepStrictEqual(asked, ["eth_estimateUserOperationGas"]);
        assert.strictEqual(part.callGasLimit, 77_777n);
        assert.isTrue(part.verificationGasLimit > 2n && part.preVerificationGas > 3n);
      }).pipe(provide, Effect.provide([TestBundler.layer(), Signer.privateKey(key(0))]));
    }),
  );

  it.effect("a chain without the entry point is said to have none", () =>
    Effect.gen(function* () {
      const account = yield* SmartAccount.coinbase();
      const error = yield* Effect.flip(UserOperation.prepare(account, [{ to: bob }]));
      assert(error._tag === "AbiError");
      assert.strictEqual(
        error.message,
        `There is no entry point 0.6 at ${EntryPoint.v06.address} on Anvil`,
      );
    }).pipe(Effect.provide([TestBundler.layer(), Signer.privateKey(key(0))])),
  );
});
