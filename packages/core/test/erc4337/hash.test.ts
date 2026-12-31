import { assert, describe, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";
import {
  getUserOperationHash,
  getUserOperationTypedData,
  toPackedUserOperation,
  type UserOperation as ViemOperation,
} from "viem/account-abstraction";
import * as TypedData from "../../src/crypto/TypedData.ts";
import { EntryPoint, UserOperation } from "../../src/erc4337.ts";
import { heldIn } from "../../src/erc4337/operation/pending.ts";
import { Hex, Tx } from "../../src/index.ts";
import { ok } from "../crypto/keys.ts";
import { Generated, operation, operationOf } from "./operations.ts";

const entryPoints = [EntryPoint.v06, EntryPoint.v07, EntryPoint.v08, EntryPoint.v09];

/**
 * The same operation as viem has it: an authorization has another name there, and an operation for
 * 0.6 holds the factory and the paymaster as that version writes them.
 */
const viem = ({ eip7702Auth, ...rest }: UserOperation.UserOperation) =>
  ({
    ...rest,
    ...(eip7702Auth && { authorization: eip7702Auth }),
    initCode: rest.factory ? Hex.concat([rest.factory, rest.factoryData ?? "0x"]) : "0x",
    paymasterAndData: rest.paymaster
      ? Hex.concat([rest.paymaster, rest.paymasterData ?? "0x"])
      : "0x",
  }) as unknown as ViemOperation;

const messageOf = <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(effect), ({ message }) => message);

describe("UserOperation", () => {
  it.effect.prop("hashes and packs as viem does", [Generated], ([generated]) =>
    Effect.forEach(entryPoints, (entryPoint) =>
      Effect.gen(function* () {
        const delegates = entryPoint.version === "0.8" || entryPoint.version === "0.9";
        const operation = operationOf(generated, delegates);
        const { chainId } = generated;
        const asViem = {
          chainId,
          entryPointAddress: entryPoint.address,
          entryPointVersion: entryPoint.version,
          userOperation: viem(operation),
        } as const;
        const hash = yield* UserOperation.hash(operation, { entryPoint, chainId });
        assert.strictEqual(hash, getUserOperationHash(asViem as never));
        if (delegates) {
          const data = yield* UserOperation.typedData(operation, { entryPoint, chainId });
          assert.strictEqual(ok(TypedData.digest(data)), hash);
          const { message } = getUserOperationTypedData(asViem as never);
          const { signature: _, ...expected } = message as typeof message & { signature: Hex.Hex };
          assert.deepStrictEqual(data.message, expected);
        }
        if (entryPoint.version === "0.6") return;
        const packed = yield* UserOperation.pack(operation);
        const expected = toPackedUserOperation(viem(operation));
        // viem writes the flag on its two bytes, and the data after it would be read as the flag's
        const initCode =
          operation.factory === "0x7702"
            ? Hex.concat([`0x7702${"00".repeat(18)}`, operation.factoryData!])
            : expected.initCode;
        assert.deepStrictEqual(packed, { ...expected, initCode } as never);
      }),
    ),
  );

  it.effect("reads a packed operation back", () =>
    Effect.gen(function* () {
      const packed = yield* UserOperation.pack(operation);
      assert.deepStrictEqual(yield* UserOperation.unpack(packed), operation);
      const { factory: _, factoryData: __, ...deployed } = operation;
      const bare = yield* UserOperation.pack(deployed);
      assert.strictEqual(bare.initCode, "0x");
      assert.deepStrictEqual(yield* UserOperation.unpack(bare), deployed);

      assert.strictEqual(
        yield* messageOf(UserOperation.unpack({ ...packed, gasFees: "0x01" })),
        "Cannot unpack gasFees: it is not 32 bytes",
      );
      assert.strictEqual(
        yield* messageOf(UserOperation.unpack({ ...packed, initCode: "0x01" })),
        "Cannot unpack initCode: it is shorter than the address of a factory",
      );
      assert.strictEqual(
        yield* messageOf(UserOperation.unpack({ ...packed, paymasterAndData: "0x01" })),
        "Cannot unpack paymasterAndData: it is shorter than a paymaster and its limits",
      );
    }),
  );

  it.effect("leaves the paymaster's own signature out of the hash of 0.9", () =>
    Effect.gen(function* () {
      const signature: Hex.Hex = `0x${"5a".repeat(65)}`;
      const chainId = 1;
      const signed = {
        ...operation,
        paymasterData: Hex.concat([
          operation.paymasterData!,
          signature,
          "0x0041",
          "0x22e325a297439656",
        ]),
      };
      const hashOf = (operation: UserOperation.Unsigned, entryPoint: EntryPoint.EntryPoint) =>
        UserOperation.hash(operation, { entryPoint, chainId });
      assert.strictEqual(
        yield* hashOf(signed, EntryPoint.v09),
        getUserOperationHash({
          chainId,
          entryPointAddress: EntryPoint.v09.address,
          entryPointVersion: "0.9",
          userOperation: { ...viem(operation), paymasterSignature: signature } as never,
        }),
      );
      // the signature can change once the account has signed
      const other = Hex.concat([
        operation.paymasterData!,
        `0x${"6b".repeat(65)}`,
        "0x0041",
        "0x22e325a297439656",
      ]);
      assert.strictEqual(
        yield* hashOf({ ...signed, paymasterData: other }, EntryPoint.v09),
        yield* hashOf(signed, EntryPoint.v09),
      );
      // the other versions hash all of it
      assert.notStrictEqual(
        yield* hashOf({ ...signed, paymasterData: other }, EntryPoint.v08),
        yield* hashOf(signed, EntryPoint.v08),
      );
      assert.strictEqual(
        yield* messageOf(
          hashOf({ ...signed, paymasterData: "0xffff22e325a297439656" }, EntryPoint.v09),
        ),
        "The signature in paymasterData is said to be longer than paymasterData",
      );
    }),
  );

  it.effect.prop("is read back from a stored handle as it was signed", [Generated], ([generated]) =>
    Effect.forEach(entryPoints, (entryPoint) =>
      Effect.gen(function* () {
        const delegates = entryPoint.version === "0.8" || entryPoint.version === "0.9";
        const operation = operationOf(generated, delegates);
        const on = { entryPoint, chainId: generated.chainId };
        const pending = yield* UserOperation.pending(operation, on);
        assert.strictEqual(pending.id, yield* UserOperation.hash(operation, on));
        const stored = Option.getOrThrow(yield* Tx.fromJson(Tx.toJson(pending)));
        assert(stored._tag === "Handle");
        const held = Option.getOrThrow(yield* heldIn(stored));
        // and what no hash holds is as it was, an `r` and an `s` without the zeros in front
        const { r = "0x0", s = "0x0", ...rest } = operation.eip7702Auth ?? {};
        const shortest = (hex: Hex.Hex) => `0x${BigInt(hex).toString(16)}`;
        const { sender, signature, eip7702Auth } = held.operation;
        assert.deepStrictEqual([held.entryPoint, sender, signature, eip7702Auth], [
          { ...entryPoint, address: entryPoint.address.toLowerCase() },
          operation.sender,
          operation.signature,
          operation.eip7702Auth && { ...rest, r: shortest(r), s: shortest(s) },
        ] as never);
      }),
    ),
  );

  it.effect.prop(
    "a text that somebody changed or cut holds no other operation, and breaks nothing",
    [Generated, Schema.Natural, Schema.Literals(["", "-", "_", ".", "A", "%"])],
    ([generated, at, by]) =>
      Effect.forEach(entryPoints, (entryPoint) =>
        Effect.gen(function* () {
          const delegates = entryPoint.version === "0.8" || entryPoint.version === "0.9";
          const operation = operationOf(generated, delegates);
          const on = { entryPoint, chainId: generated.chainId };
          const pending = yield* UserOperation.pending(operation, on);
          const text = pending.signed!;
          const place = at % text.length;
          // cut anywhere, and at its end: there is no operation left
          for (const end of [place, -1 - (at % 9)]) {
            const cut = { ...pending, signed: text.slice(0, end) };
            assert.isTrue(Option.isNone(yield* heldIn(cut)));
          }
          for (const signed of [
            text.slice(0, place) + by,
            text.slice(0, place) + by + text.slice(place + 1),
            text.slice(place),
            text
              .split(".")
              .toSpliced(at % text.split(".").length, 1, by)
              .join("."),
          ]) {
            const held = yield* heldIn({ ...pending, signed });
            if (Option.isNone(held)) continue;
            // what no hash holds is what a bundler checks: the signatures
            const changed = { ...on, entryPoint: held.value.entryPoint };
            assert.strictEqual(
              yield* UserOperation.hash(held.value.operation, changed),
              pending.id,
            );
          }
        }),
      ),
  );

  it.effect("refuses what no entry point of a version takes", () =>
    Effect.gen(function* () {
      const on = (entryPoint: EntryPoint.EntryPoint) => ({ entryPoint, chainId: 1 });
      const delegated = { ...operation, factory: "0x7702" } as const;
      assert.deepStrictEqual(
        yield* Effect.forEach(entryPoints, (entryPoint) =>
          messageOf(UserOperation.hash(delegated, on(entryPoint))),
        ),
        [
          "Entry point 0.6 has no factory 0x7702: leave it out of the operation",
          "Entry point 0.7 has no factory 0x7702: leave it out of the operation",
          "An operation with the factory 0x7702 needs its eip7702Auth",
          "An operation with the factory 0x7702 needs its eip7702Auth",
        ],
      );
      assert.deepStrictEqual(
        yield* Effect.forEach([EntryPoint.v06, EntryPoint.v07], (entryPoint) =>
          messageOf(UserOperation.typedData(operation, on(entryPoint))),
        ),
        [
          "Entry point 0.6 hashes no typed data: sign the hash",
          "Entry point 0.7 hashes no typed data: sign the hash",
        ],
      );
      assert.strictEqual(
        yield* messageOf(UserOperation.pack({ ...operation, callGasLimit: 1n << 128n })),
        `Cannot pack callGasLimit: ${1n << 128n} is no uint128`,
      );
      assert.include(
        yield* messageOf(UserOperation.hash({ ...operation, nonce: -1n }, on(EntryPoint.v06))),
        "uint256",
      );
      for (const field of ["nonce", "preVerificationGas"] as const) {
        const reasons = yield* Effect.forEach(entryPoints, (entryPoint) =>
          UserOperation.hash({ ...operation, [field]: 1n << 256n }, on(entryPoint)).pipe(
            Effect.flip,
            Effect.map(({ reason }) => reason._tag),
          ),
        );
        assert.deepStrictEqual(reasons, Array(4).fill("OutOfRange"), field);
      }
      assert.include(
        yield* messageOf(UserOperation.hash({ ...operation, callData: "0x1" }, on(EntryPoint.v07))),
        "callData",
      );
    }),
  );
});
