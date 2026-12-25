/** The hash of an operation, as the contract of each entry point computes it. */
import { assert } from "@effect/vitest";
import { Arbitrary, Effect } from "effect";
import { encodeFunctionData } from "viem";
import { entryPoint06Abi, entryPoint08Abi } from "viem/account-abstraction";
import { UserOperation } from "../../src/erc4337.ts";
import { toV06 } from "../../src/erc4337/operation/forms.ts";
import { type Address, Hex, type RpcError } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestBundler } from "../../src/testing.ts";
import { ok } from "../crypto/keys.ts";
import { anvil } from "../harness/anvil.ts";
import { initCode, versions } from "../harness/entryPoints.ts";
import { Generated, operation as written } from "./operations.ts";

const CHAIN = 31337;
const MARK = "0x22e325a297439656";
const FLAG = `0x7702${"00".repeat(18)}` as Address.Address;

/** What puts the account there. The flag of a delegation is written on 2 bytes, or on 20. */
const FACTORIES = ["none", "deployed", "0x7702", FLAG] as const;
/** The paymaster, and its signature after its data: only 0.9 does not hash that signature. */
const PAYMASTERS = ["none", "no signature", "empty signature", "signature"] as const;
/** How many operations are drawn of each mix. */
const DRAWN = 12;

type Case = readonly [
  factory: (typeof FACTORIES)[number],
  paymaster: (typeof PAYMASTERS)[number],
  generated: Generated,
];

const draw = (factories: ReadonlyArray<Case[0]>) =>
  Effect.forEach(
    factories.flatMap((factory) => PAYMASTERS.map((paymaster) => [factory, paymaster] as const)),
    (mix) =>
      Effect.map(Arbitrary.sampleEffect(Arbitrary.schema(Generated), { count: DRAWN }), (drawn) =>
        drawn.map((generated): Case => [...mix, generated]),
      ),
  ).pipe(Effect.map((cases) => cases.flat()));

const signatureOf = (paymaster: Case[1], { auth, signature }: Generated): Hex.Hex => {
  if (paymaster === "no signature") return "0x";
  const bytes = paymaster === "signature" ? Hex.concat([auth.r, signature]) : "0x";
  return Hex.concat([bytes, `0x${Hex.size(bytes).toString(16).padStart(4, "0")}`, MARK]);
};

const operationOf = ([factory, paymaster, generated]: Case) => {
  const { factoryAddress, factoryData, paymaster: drawn, chainId: _, auth, ...rest } = generated;
  const { paymasterData, ...sponsor } = drawn ?? {
    paymaster: factoryAddress,
    paymasterData: factoryData,
    paymasterVerificationGasLimit: 0n,
    paymasterPostOpGasLimit: 1n,
  };
  const delegates = factory === "0x7702" || factory === FLAG;
  return {
    ...rest,
    factory: factory === "none" ? undefined : factory === "deployed" ? factoryAddress : factory,
    factoryData: factory === "none" ? undefined : factoryData,
    ...(paymaster !== "none" && {
      ...sponsor,
      paymasterData: Hex.concat([paymasterData, signatureOf(paymaster, generated)]),
    }),
    ...(delegates && {
      eip7702Auth: {
        chainId: BigInt(CHAIN),
        nonce: 7n,
        address: factoryAddress,
        yParity: 1,
        ...auth,
      },
    }),
  } as unknown as UserOperation.UserOperation;
};

anvil("The hash of an operation", (it) => {
  for (const version of versions) {
    const factories = version === "0.8" || version === "0.9" ? FACTORIES : FACTORIES.slice(0, 2);

    /** What the contract says, with the code that a delegated account would have. */
    const asked = Effect.fnUntraced(function* (
      to: Address.Address,
      operation: UserOperation.UserOperation,
    ) {
      const { sender, eip7702Auth } = operation;
      const data =
        version === "0.6"
          ? encodeFunctionData({
              abi: entryPoint06Abi,
              functionName: "getUserOpHash",
              args: [ok(toV06(operation))],
            })
          : encodeFunctionData({
              abi: entryPoint08Abi,
              functionName: "getUserOpHash",
              args: [yield* UserOperation.pack(operation)],
            });
      return yield* Eth.call(
        { to, data },
        "latest",
        eip7702Auth && { [sender]: { code: Hex.concat(["0xef0100", eip7702Auth.address]) } },
      );
    });

    it.effect(`${version}: is the contract's, for ${DRAWN} operations of each mix`, () =>
      Effect.gen(function* () {
        const entryPoint = yield* TestBundler.deployEntryPoint(version, initCode(version));
        const cases = yield* draw(factories);
        assert.strictEqual(cases.length, factories.length * PAYMASTERS.length * DRAWN);
        yield* Effect.forEach(
          cases,
          Effect.fnUntraced(function* (one) {
            const operation = operationOf(one);
            const hash = yield* UserOperation.hash(operation, { entryPoint, chainId: CHAIN });
            const message = `${one[0]}, ${one[1]}, ${Hex.size(operation.paymasterData ?? "0x")}`;
            assert.strictEqual(hash, yield* asked(entryPoint.address, operation), message);
          }),
          { concurrency: 16, discard: true },
        );
      }),
    );

    if (version !== "0.9") continue;
    it.effect("0.9: reads the mark of a signature of the paymaster as the contract does", () =>
      Effect.gen(function* () {
        const entryPoint = yield* TestBundler.deployEntryPoint(version, initCode(version));
        const both = Effect.fnUntraced(function* (paymasterData: Hex.Hex) {
          const operation = { ...written, paymasterData };
          const theirs = yield* Effect.result(asked(entryPoint.address, operation));
          const ours = yield* Effect.result(
            UserOperation.hash(operation, { entryPoint, chainId: CHAIN }),
          );
          return { theirs, ours };
        });
        for (const data of [
          MARK, // no length before it
          `0x00${MARK.slice(2)}`,
          `0x0000${MARK.slice(2)}`, // an empty signature, alone and after some data
          `0xaabb0000${MARK.slice(2)}`,
          `0xaabb0001${MARK.slice(2)}`,
          `0xaabb0002${MARK.slice(2)}`,
          `0xaabb0000${MARK.slice(2)}00`, // not at the end
        ] as const) {
          const { theirs, ours } = yield* both(data);
          assert.deepStrictEqual(ours, theirs as never, data);
        }
        // longer than what is before it: nobody has a hash for it
        const { theirs, ours } = yield* both(`0xaabb0003${MARK.slice(2)}`);
        assert.strictEqual(theirs._tag === "Failure" && theirs.failure._tag, "RpcError");
        assert.strictEqual(
          (theirs as { failure: RpcError.RpcError }).failure.reason._tag,
          "ExecutionReverted",
        );
        assert.strictEqual(ours._tag === "Failure" && ours.failure._tag, "AbiError");
      }),
    );
  }
});
