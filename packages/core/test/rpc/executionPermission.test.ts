import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expectTypeOf } from "vite-plus/test";
import * as Address from "../../src/primitives/Address.ts";
import { ExecutionPermission, type Method, Wallet } from "../../src/rpc.ts";
import * as MockProvider from "../../src/testing/MockProvider.ts";
import * as Eip1193 from "../../src/transport/Eip1193.ts";
import type { Transport } from "../../src/transport/service.ts";

const user = Address.makeUnsafe("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");
const session = Address.makeUnsafe("0x016562aA41A8697720ce0943F003141f5dEAe006");
const manager = Address.makeUnsafe("0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3");
const wire = Address.checksum;

/** The example of the ERC, with an address where it writes "0x...". */
const allowance = {
  type: "native-token-allowance",
  isAdjustmentAllowed: false,
  data: { allowance: "0x1DCD6500" },
};
const expiry: ExecutionPermission.Expiry = { type: "expiry", data: { timestamp: 1577840461 } };
const asked: ExecutionPermission.Request = {
  chainId: 1,
  from: user,
  to: session,
  permission: allowance,
  rules: [expiry],
};

/** What a wallet writes for it: more than was asked, as `isAdjustmentAllowed` lets it. */
const granted = {
  chainId: "0x01",
  from: user,
  to: session,
  permission: { ...allowance, isAdjustmentAllowed: true, data: { allowance: "0x1DCD65000000" } },
  rules: [expiry],
  context: "0x016562aa41a8697720ce0943f003141f5deae0060000771577157715",
  dependencies: [{ factory: manager, factoryData: "0x1234" }],
  delegationManager: manager,
};

/** Runs against a wallet that answers `method` with `payload` untouched. */
const answering =
  (method: Method.Any, payload: unknown) =>
  <A, E>(program: Effect.Effect<A, E, Transport>) => {
    const provider = MockProvider.make([
      { method: method.method, respond: () => Effect.succeed(payload) },
    ]);
    return Effect.map(Effect.provide(program, Eip1193.layer(provider)), (answer) => ({
      answer,
      requests: provider.requests,
    }));
  };

describe("Wallet: execution permissions (ERC-7715)", () => {
  it.effect("asks for a list, which is the params themselves", () =>
    Effect.gen(function* () {
      const { answer, requests } = yield* Wallet.requestExecutionPermissions([asked]).pipe(
        answering(Wallet.requestExecutionPermissions, [granted]),
      );
      assert.deepStrictEqual(requests, [
        {
          method: "wallet_requestExecutionPermissions",
          params: [
            {
              chainId: "0x1",
              from: wire(user),
              to: wire(session),
              permission: allowance,
              rules: [expiry],
            },
          ],
        },
      ]);
      const permission = answer[0]!;
      assert.strictEqual(permission.chainId, 1);
      assert.isTrue(Address.equals(permission.to, session));
      assert.deepStrictEqual(permission.permission.data, { allowance: "0x1DCD65000000" });
      assert.strictEqual(permission.context, granted.context);
      assert.isTrue(Address.equals(permission.delegationManager, manager));
      assert.strictEqual(permission.dependencies[0]?.factoryData, "0x1234");
      // the rule that the ERC defines is read from the open ones
      const rule = permission.rules?.find(Schema.is(ExecutionPermission.expirySchema));
      assert.strictEqual(rule?.data.timestamp, 1577840461);
    }),
  );

  it.effect("a handler is given the list, whatever is in it", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([
        MockProvider.handler(Wallet.requestExecutionPermissions, (requests) =>
          Effect.succeed(
            requests.map((request) => ({
              ...request,
              context: "0xbeef" as const,
              dependencies: [],
              delegationManager: manager,
            })),
          ),
        ),
      ]);
      const ask = (requests: ReadonlyArray<ExecutionPermission.Request>) =>
        Effect.provide(Wallet.requestExecutionPermissions(requests), Eip1193.layer(provider));
      assert.lengthOf(yield* ask([asked, { ...asked, chainId: 10 }]), 2);
      assert.deepStrictEqual(yield* ask([]), []);
    }),
  );

  it.effect("leaves out what is not asked, and reads a null as no rule", () =>
    Effect.gen(function* () {
      const { answer, requests } = yield* Wallet.requestExecutionPermissions([
        { chainId: 8453, to: session, permission: allowance },
      ]).pipe(answering(Wallet.requestExecutionPermissions, [{ ...granted, rules: null }]));
      assert.deepStrictEqual(requests[0]?.params, [
        { chainId: "0x2105", to: wire(session), permission: allowance },
      ]);
      assert.isFalse("rules" in answer[0]!);
    }),
  );

  it.effect("reads what was granted, and what the wallet can grant", () =>
    Effect.gen(function* () {
      const known = yield* Wallet.getGrantedExecutionPermissions().pipe(
        answering(Wallet.getGrantedExecutionPermissions, [granted, { ...granted, chainId: "0xa" }]),
      );
      assert.deepStrictEqual(
        known.answer.map(({ chainId }) => chainId),
        [1, 10],
      );
      assert.deepStrictEqual(known.requests, [
        { method: "wallet_getGrantedExecutionPermissions", params: [] },
      ]);

      const supported = yield* Wallet.getSupportedExecutionPermissions().pipe(
        answering(Wallet.getSupportedExecutionPermissions, {
          "native-token-allowance": { chainIds: ["0x123", "0x345"], ruleTypes: ["expiry"] },
          "erc20-token-allowance": { chainIds: [], ruleTypes: [] },
        }),
      );
      assert.deepStrictEqual(supported.answer, {
        "native-token-allowance": { chainIds: [0x123, 0x345], ruleTypes: ["expiry"] },
        "erc20-token-allowance": { chainIds: [], ruleTypes: [] },
      });
      assert.deepStrictEqual(supported.requests, [
        { method: "wallet_getSupportedExecutionPermissions", params: [] },
      ]);
    }),
  );

  it.effect.each([null, undefined, {}, { chainIds: ["0x1"] }])(
    "takes one back, whatever the wallet says when it is done: %o",
    (said) =>
      Effect.gen(function* () {
        const { answer, requests } = yield* Wallet.revokeExecutionPermission({
          permissionContext: "0xbeef",
        }).pipe(answering(Wallet.revokeExecutionPermission, said));
        assert.isUndefined(answer);
        // one object, by name, as the ERC writes it
        assert.deepStrictEqual(requests, [
          { method: "wallet_revokeExecutionPermission", params: { permissionContext: "0xbeef" } },
        ]);
      }),
  );

  it.effect.each([
    ["no list", granted],
    ["nothing", null],
    ["no context", [{ ...granted, context: undefined }]],
    ["a context that is no hex", [{ ...granted, context: "0x0x01" }]],
    ["a manager that is no address", [{ ...granted, delegationManager: "0x1234" }]],
    ["no manager", [{ ...granted, delegationManager: null }]],
    ["a chain above what a number holds", [{ ...granted, chainId: `0x${"f".repeat(64)}` }]],
    ["a chain that is a number", [{ ...granted, chainId: 1 }]],
    ["an account that is no address", [{ ...granted, to: "vitalik.eth" }]],
    ["no list of dependencies", [{ ...granted, dependencies: undefined }]],
    ["half a dependency", [{ ...granted, dependencies: [{ factory: manager }] }]],
    ["data that is a list of nothing", [{ ...granted, permission: { ...allowance, data: null } }]],
  ])("an answer with %s cannot be read, and is no permission", ([, payload]) =>
    Effect.gen(function* () {
      const error = yield* Wallet.requestExecutionPermissions([asked]).pipe(
        answering(Wallet.requestExecutionPermissions, payload),
        Effect.flip,
      );
      assert.strictEqual(error._tag, "CodecError");
    }),
  );

  it.effect("a type named as a part of an object is one more name", () =>
    Effect.gen(function* () {
      const payload: unknown = JSON.parse(
        '{"__proto__":{"chainIds":["0x1"],"ruleTypes":["polluted"]},"constructor":{"chainIds":[],"ruleTypes":[]}}',
      );
      const { answer } = yield* Wallet.getSupportedExecutionPermissions().pipe(
        answering(Wallet.getSupportedExecutionPermissions, payload),
      );
      assert.isUndefined(({} as { ruleTypes?: unknown }).ruleTypes);
      assert.deepStrictEqual(answer["constructor"], { chainIds: [], ruleTypes: [] });
    }),
  );

  it.effect("a user who refuses, and a wallet that does not have it, say so", () =>
    Effect.gen(function* () {
      const refusing = (code: number) =>
        MockProvider.make([
          {
            method: "wallet_requestExecutionPermissions",
            respond: () => Effect.fail({ code, message: "no" }),
          },
        ]);
      for (const [code, reason] of [
        [4001, "UserRejectedRequest"],
        [-32601, "MethodNotFound"],
        // MetaMask, of a chain or a type that it has not turned on
        [-32004, "MethodNotSupported"],
      ] as const) {
        const error = yield* Wallet.requestExecutionPermissions([asked]).pipe(
          Effect.provide(Eip1193.layer(refusing(code))),
          Effect.flip,
        );
        assert.strictEqual(error._tag === "RpcError" && error.reason._tag, reason);
      }
    }),
  );

  it("types the envelope, and leaves what a type holds open", () => {
    expectTypeOf<ExecutionPermission.Expiry>().toExtend<ExecutionPermission.Rule>();
    expectTypeOf<ExecutionPermission.ExecutionPermission>().toExtend<ExecutionPermission.Request>();
    expectTypeOf<ExecutionPermission.Permission["data"]>().toEqualTypeOf<{
      readonly [name: string]: unknown;
    }>();
    expectTypeOf<ExecutionPermission.Request["from"]>().toEqualTypeOf<
      Address.Address | undefined
    >();
    expectTypeOf(Wallet.requestExecutionPermissions)
      .parameter(0)
      .toEqualTypeOf<ReadonlyArray<ExecutionPermission.Request>>();
    // @ts-expect-error -- the account that may act has to be named
    void ({ chainId: 1, permission: allowance } satisfies ExecutionPermission.Request);
  });
});
