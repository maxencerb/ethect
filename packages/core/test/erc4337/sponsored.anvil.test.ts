import { assert } from "@effect/vitest";
import { Effect, Layer, Option, Result } from "effect";
import { anvil as anvilChain } from "../../src/chains.ts";
import { fromV06 } from "../../src/erc4337/operation/forms.ts";
import { EntryPoint, Paymaster, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import { Address, Call, Hex, Revert, Signer, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth, PaymasterRpc } from "../../src/rpc.ts";
import type { PaymasterData } from "../../src/rpc/shapes/bundler/PaymasterData.ts";
import type { V06 } from "../../src/rpc/shapes/bundler/UserOperation.ts";
import { MockProvider, TestBundler } from "../../src/testing.ts";
import { InsufficientAllowance, Token } from "../contract/definitions.ts";
import * as ChargingCode from "../fixtures/contracts/Charging.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { bob, ether, giving, key, setup } from "./kit.ts";
import { deploySimple, simple } from "./simple.ts";
import { sendNow } from "../tx/kit.ts";
import { sponsor } from "./sponsor.ts";

const Keys = Layer.merge(TestBundler.layer(), Signer.privateKey(key(0)));
const v06 = { ...EntryPoint.v06, version: "0.6" as const };

/** A paymaster that takes one unit of a token from the account after its calls. */
const charging = Effect.fnUntraced(function* (
  entryPoint: EntryPoint.EntryPoint,
  token: Address.Address,
) {
  const paymaster = yield* deploy(ChargingCode, token);
  const [from] = yield* Eth.accounts();
  yield* sendNow(
    from!,
    EntryPoint.Contract(entryPoint.address).depositTo(paymaster).pipe(Tx.value(ether)),
  );
  const paid = Effect.succeed({
    paymaster,
    paymasterData: "0x",
    paymasterVerificationGasLimit: 100_000n,
    paymasterPostOpGasLimit: 100_000n,
  } as const);
  const layer = Layer.succeed(Paymaster.Paymaster)({ stub: () => paid, data: () => paid });
  return { paymaster, layer };
});

/** What the two calls of a program are refused for. */
const refusal = (token: Address.Address) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(Tx.send(giving(token, yield* Signer.address)));
    if (error._tag !== "SignerError") return assert.fail(error._tag);
    const { reason, code, message } = Option.getOrThrow(UserOperation.refused(error));
    return [reason, code, message];
  });

anvil("An operation somebody else pays for", (it) => {
  it.effect("by a contract of one's own: the account holds nothing", () =>
    Effect.gen(function* () {
      const deployed = yield* deploySimple("0.7");
      const token = yield* deploy(TokenCode);
      const { paymaster, layer } = yield* sponsor({ ...deployed.entryPoint, version: "0.7" });
      const deposit = EntryPoint.Contract(deployed.entryPoint.address).balanceOf(paymaster);
      const before = yield* deposit;
      yield* Effect.gen(function* () {
        const me = yield* Signer.address;
        yield* Tx.send(giving(token, me));
        assert.strictEqual(yield* Eth.getBalance(me), 0n);
      }).pipe(
        Effect.provide(SmartAccount.sponsored(simple(deployed)).pipe(Layer.provide([Keys, layer]))),
      );
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      assert.isTrue((yield* deposit) < before);
    }),
  );

  it.effect("by a service: asked twice, with the context, about an unsigned operation", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { stub, pay } = yield* sponsor(v06);
      const context = { sponsorshipPolicyId: "sp_example" };
      const asked: Array<ReadonlyArray<unknown>> = [];
      const joined = ({ paymaster, paymasterData }: Paymaster.Sponsorship) => ({
        paymasterAndData: Hex.concat(paymaster, paymasterData),
      });
      const service = MockProvider.make([
        MockProvider.handler(Eth.chainId, () => Effect.succeed(anvilChain.id)),
        MockProvider.handler(PaymasterRpc.getPaymasterStubData, (operation, ...rest) => {
          asked.push(["stub", "signature" in operation, ...rest]);
          return Effect.succeed(joined(stub));
        }),
        MockProvider.handler(PaymasterRpc.getPaymasterData, (operation, ...rest) => {
          asked.push(["data", operation.callGasLimit > 0n, ...rest]);
          const signed = { ...(operation as V06), signature: "0x" } as const;
          return Effect.map(pay(Result.getOrThrow(fromV06(signed))), joined);
        }),
      ]);
      const Mine = SmartAccount.sponsored(SmartAccount.coinbase()).pipe(
        Layer.provide([
          Keys,
          Paymaster.layer(anvilChain.pipe(Transport.eip1193(service)), { context }),
        ]),
      );
      yield* Effect.gen(function* () {
        const me = yield* Signer.address;
        yield* Tx.send(giving(token, me));
        assert.strictEqual(yield* Eth.getBalance(me), 0n);
      }).pipe(Effect.provide(Mine));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      const rest = [EntryPoint.v06.address, anvilChain.id, context];
      assert.deepStrictEqual(asked, [
        ["stub", false, ...rest],
        ["data", true, ...rest],
      ]);
    }),
  );

  /** Sends as somebody the paymaster charges: with no approval, then with one. */
  const charged = (token: Address.Address, paymaster: Address.Address) =>
    Effect.gen(function* () {
      const me = yield* Signer.address;
      const { mint, transfer, approve, balanceOf } = Token(token);
      const calls = [mint(me, 10n), transfer(bob, 4n)] as const;
      const failure = yield* Effect.flip(Tx.send(calls));
      if (failure._tag !== "TxReverted") return assert.fail(failure._tag);
      // the calls ran, and nothing of them is left
      assert.strictEqual(yield* balanceOf(bob), 0n);
      assert.lengthOf(failure.receipts, 1);
      assert.isUndefined(failure.call);
      assert.isTrue(Option.isNone(Call.callOf(failure)));
      yield* Tx.send([...calls, approve(paymaster, 1n)]);
      assert.deepStrictEqual([yield* balanceOf(bob), yield* balanceOf(paymaster)], [4n, 1n]);
      return failure;
    });

  it.effect("is undone when the paymaster cannot take its due: 0.6 does not say which it was", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { paymaster, layer } = yield* charging(v06, token);
      const { reason, message } = yield* charged(token, paymaster).pipe(
        Effect.provide(
          SmartAccount.sponsored(SmartAccount.coinbase()).pipe(Layer.provide([Keys, layer])),
        ),
      );
      assert.deepStrictEqual(reason, new Revert.Unknown({ selector: "0x", data: "0x" }));
      assert.strictEqual(
        message,
        `The calls were undone. Either one of them reverted without data, or they all ran and the paymaster ${paymaster} could not take its due: look at what the account approved to it`,
      );
    }),
  );

  for (const version of ["0.7", "0.8", "0.9"] as const) {
    it.effect(`is undone when the paymaster cannot take its due: ${version} says why`, () =>
      Effect.gen(function* () {
        const deployed = yield* deploySimple(version);
        const token = yield* deploy(TokenCode);
        const { paymaster, layer } = yield* charging(deployed.entryPoint, token);
        const { reason, message } = yield* charged(token, paymaster).pipe(
          Effect.provide(
            SmartAccount.sponsored(simple(deployed)).pipe(Layer.provide([Keys, layer])),
          ),
        );
        // read with the errors of the calls
        const due = new InsufficientAllowance({ spender: paymaster, allowance: 0n, needed: 1n });
        assert.deepStrictEqual(reason, due);
        assert.strictEqual(
          message,
          `The calls ran, and were undone: the paymaster ${paymaster} could not take its due after them. It reverted: ${due.message}`,
        );
      }),
    );
  }

  it.effect("is refused when the paymaster has nothing, or did not sign it", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const paidBy = (layer: Layer.Layer<Paymaster.Paymaster>) =>
        Effect.provide(
          refusal(token),
          SmartAccount.sponsored(SmartAccount.coinbase()).pipe(Layer.provide([Keys, layer])),
        );
      const poor = yield* sponsor(v06, { funds: 1n });
      const right = yield* sponsor(v06);
      // the fields of an estimate, which nobody signed
      const unsigned = Layer.succeed(Paymaster.Paymaster)({
        stub: () => Effect.succeed(right.stub),
        data: () => Effect.succeed(right.stub),
      });
      const says = (paymaster: Address.Address, code: string, bundler: string) => [
        "Paymaster",
        code,
        `The paymaster ${paymaster} does not pay for it (the bundler said: ${bundler})`,
      ];
      assert.deepStrictEqual(
        [yield* paidBy(poor.layer), yield* paidBy(unsigned)],
        [
          says(poor.paymaster, "AA31", "AA31 paymaster deposit too low"),
          says(right.paymaster, "AA34", "AA34 signature error"),
        ],
      );
    }),
  );

  it.effect("is not signed when the answer names nobody who pays", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const right = yield* sponsor(v06);
      let signed = 0;
      const Counted = Layer.effect(
        Signer.Digests,
        Effect.map(Signer.Digests, (digests) => ({
          ...digests,
          signDigest: (from, digest) =>
            Effect.suspend(() => {
              signed += 1;
              return digests.signDigest(from, digest);
            }),
        })),
      ).pipe(Layer.provide(Signer.privateKey(key(0))));
      const paidBy = <E>(layer: Layer.Layer<Paymaster.Paymaster, E>) =>
        Effect.provide(
          Effect.andThen(
            Effect.flatMap(Signer.address, (me) => Anvil.setBalance(me, ether)),
            refusal(token),
          ),
          SmartAccount.sponsored(SmartAccount.coinbase()).pipe(
            Layer.provide([TestBundler.layer(), Counted, layer]),
          ),
        );
      const service = (answer: PaymasterData) =>
        Paymaster.layer(
          anvilChain.pipe(
            Transport.eip1193(
              MockProvider.make([
                MockProvider.handler(Eth.chainId, () => Effect.succeed(anvilChain.id)),
                MockProvider.handler(PaymasterRpc.getPaymasterStubData, () =>
                  Effect.succeed({ ...answer, isFinal: true }),
                ),
              ]),
            ),
          ),
        );
      // a contract that pays for the estimate, and then does not
      const changing = Layer.succeed(Paymaster.Paymaster)({
        stub: () => Effect.succeed(right.stub),
        data: () => Effect.succeed({ ...right.stub, paymaster: Address.zero }),
      });
      const zero = `the paymaster answered with ${Address.zero}, which is the zero address`;
      const said = [
        [service({ paymasterAndData: Address.zero }), zero],
        [service({ paymaster: Address.zero, paymasterData: "0x" }), zero],
        [service({ paymasterAndData: "0x1234" }), "0x1234, which is no address"],
        [changing, zero],
      ] as const;
      for (const [layer, why] of said) {
        const [reason, , message] = yield* paidBy(layer);
        assert.strictEqual(reason, "Paymaster");
        assert.include(message, why);
      }
      assert.strictEqual(signed, 0);
    }),
  );

  it.effect("is asked once when its first answer is the last one, with the gas it says", () =>
    Effect.gen(function* () {
      const deployed = yield* deploySimple("0.7");
      const token = yield* deploy(TokenCode);
      const entryPoint = { ...deployed.entryPoint, version: "0.7" as const };
      const { stub } = yield* sponsor(entryPoint);
      const gas = { paymasterVerificationGasLimit: 123_456n, paymasterPostOpGasLimit: 7_777n };
      let asked = 0;
      const Final = Layer.succeed(Paymaster.Paymaster)({
        stub: () => Effect.succeed({ ...stub, ...gas, isFinal: true }),
        data: () => {
          asked += 1;
          return Effect.succeed(stub);
        },
      });
      const operation = yield* simple(deployed).pipe(
        Effect.flatMap((account) =>
          UserOperation.prepareSponsored(account, giving(token, account.address)),
        ),
        Effect.provide([Keys, Final]),
      );
      const { paymasterVerificationGasLimit, paymasterPostOpGasLimit } = operation;
      assert.deepStrictEqual({ paymasterVerificationGasLimit, paymasterPostOpGasLimit }, gas);
      assert.strictEqual(asked, 0);
      assert.isFalse("isFinal" in operation);
    }),
  );

  it.effect("says it is the service that does not pay", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const service = MockProvider.make([
        MockProvider.handler(Eth.chainId, () => Effect.succeed(anvilChain.id)),
        MockProvider.handler(PaymasterRpc.getPaymasterStubData, () =>
          Effect.fail({ code: -32000, message: "The policy sp_example has no gas left" }),
        ),
      ]);
      const Mine = SmartAccount.sponsored(SmartAccount.coinbase()).pipe(
        Layer.provide([Keys, Paymaster.layer(anvilChain.pipe(Transport.eip1193(service)))]),
      );
      assert.deepStrictEqual(yield* Effect.provide(refusal(token), Mine), [
        "Paymaster",
        undefined,
        "The paymaster service does not pay for the operation: The policy sp_example has no gas left",
      ]);
    }),
  );
});
