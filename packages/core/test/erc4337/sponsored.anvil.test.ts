import { assert } from "@effect/vitest";
import { Effect, Layer, Option, Result } from "effect";
import { anvil as anvilChain } from "../../src/chains.ts";
import { fromV06 } from "../../src/erc4337/operation/forms.ts";
import { EntryPoint, Paymaster, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import { type Address, Hex, Signer, Transport, Tx } from "../../src/index.ts";
import { Eth, PaymasterRpc } from "../../src/rpc.ts";
import type { V06 } from "../../src/rpc/shapes/bundler/UserOperation.ts";
import { MockProvider, TestBundler } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { bob, giving, key, setup } from "./kit.ts";
import { deploySimple, simple } from "./simple.ts";
import { sponsor } from "./sponsor.ts";

const Keys = Layer.merge(TestBundler.layer(), Signer.privateKey(key(0)));
const v06 = { ...EntryPoint.v06, version: "0.6" as const };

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
