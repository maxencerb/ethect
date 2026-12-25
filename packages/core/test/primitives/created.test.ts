import { createECDH } from "node:crypto";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { getCreate2Address, getCreateAddress, keccak256 } from "viem";
import { Address, Hash, Hex } from "../../src/index.ts";
import { accounts } from "../crypto/keys.ts";

const zeros = `0x${"00".repeat(32)}` as const;
const Nonce = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }));

describe("Address.fromCreate", () => {
  it.effect("gives the address of the first contracts of an account", () =>
    Effect.gen(function* () {
      const from = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
      assert.strictEqual<string>(
        yield* Address.fromCreate({ from, nonce: 0 }),
        "0x5fbdb2315678afecb367f032d93f642f64180aa3",
      );
      assert.strictEqual<string>(
        yield* Address.fromCreate({ from, nonce: 1 }),
        "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512",
      );
    }),
  );

  it.effect.prop("is what viem computes", [Hex.sized(20), Nonce], ([hex, nonce]) =>
    Effect.gen(function* () {
      const from = yield* Address.make(hex);
      for (const each of [nonce, nonce % 256, nonce % 130]) {
        assert.strictEqual<string>(
          yield* Address.fromCreate({ from, nonce: each }),
          getCreateAddress({ from, nonce: BigInt(each) }).toLowerCase(),
        );
      }
    }),
  );

  it.effect("fails on a nonce that is none, and on an address forced through a cast", () =>
    Effect.gen(function* () {
      for (const nonce of [-1, 1.5, Number.NaN, 2 ** 53]) {
        const error = yield* Effect.flip(Address.fromCreate({ from: Address.zero, nonce }));
        assert.strictEqual(error.reason._tag, "Nonce");
        assert.include(error.message, `got ${nonce}`);
      }
      const short = "0x1234" as Address.Address;
      const error = yield* Effect.flip(Address.fromCreate({ from: short, nonce: 0 }));
      assert.strictEqual(error.reason._tag, "Length");
      assert.strictEqual(error.message, "An address has 40 characters after 0x, and 0x1234 has 4");
    }),
  );
});

describe("Address.fromPublicKey", () => {
  it.effect.each(accounts.slice(0, 3))("is the address of the key, as viem says", ({ viem }) =>
    Effect.gen(function* () {
      assert.strictEqual<string>(
        yield* Address.fromPublicKey(viem.publicKey),
        viem.address.toLowerCase(),
      );
    }),
  );

  it.effect("refuses what is no uncompressed key of secp256k1", () =>
    Effect.gen(function* () {
      const [, , { viem }] = accounts as [unknown, unknown, (typeof accounts)[number]];
      const { publicKey } = viem;
      const p256 = createECDH("prime256v1");
      const cases: ReadonlyArray<readonly [publicKey: Hex.Hex, says: string]> = [
        [Hex.fromBytes(secp256k1.getPublicKey(accounts[2]!.key, true)), "a compressed one"],
        // with no `04` before it, as some libraries write it
        [Hex.slice(publicKey, 1), "65 bytes of 0x-prefixed hex that start with 04"],
        [`0x05${publicKey.slice(4)}`, "that start with 04"],
        ["0xzz", "got 0xzz"],
        // a KMS asked for the wrong curve
        [Hex.fromBytes(Uint8Array.from(p256.generateKeys())), "of another curve"],
        [Hex.concat(Hex.slice(publicKey, 0, 64), "0x00"), "it was changed"],
        [`0x04${"ff".repeat(64)}`, "no point of secp256k1"],
      ];
      for (const [given, says] of cases)
        assert.include((yield* Effect.flip(Address.fromPublicKey(given))).message, says);
    }),
  );
});

describe("Address.fromCreate2", () => {
  it.effect("a salt of another size, or that is no hex, says which it is", () =>
    Effect.gen(function* () {
      const initCodeHash = Hash.keccak256(Uint8Array.of());
      for (const [salt, reason] of [
        ["0x01", "Length"],
        [`0x${"00".repeat(33)}`, "Length"],
        [`0x${"zz".repeat(32)}`, "Characters"],
      ] as const) {
        const input = { from: Address.zero, salt, initCodeHash };
        const error = yield* Effect.flip(Address.fromCreate2(input));
        assert.strictEqual(error.reason._tag, reason);
        assert.include(error.message, "Expected 32 bytes in salt, got ");
      }
    }),
  );

  // the examples of EIP-1014
  it.effect.each([
    [Address.zero, zeros, "0x00", "0x4D1A2e2bB4F88F0250f26Ffff098B0b30B26BF38"],
    [
      "0xdeadbeef00000000000000000000000000000000",
      zeros,
      "0x00",
      "0xB928f69Bb1D91Cd65274e3c79d8986362984fDA3",
    ],
    [
      "0xdeadbeef00000000000000000000000000000000",
      "0x000000000000000000000000feed000000000000000000000000000000000000",
      "0x00",
      "0xD04116cDd17beBE565EB2422F2497E06cC1C9833",
    ],
    [Address.zero, zeros, "0xdeadbeef", "0x70f2b2914A2a4b783FaEFb75f459A580616Fcb5e"],
    [
      "0x00000000000000000000000000000000deadbeef",
      "0x00000000000000000000000000000000000000000000000000000000cafebabe",
      "0xdeadbeef",
      "0x60f3f640a8508fC6a86d45DF051962668E1e8AC7",
    ],
    [
      "0x00000000000000000000000000000000deadbeef",
      "0x00000000000000000000000000000000000000000000000000000000cafebabe",
      `0x${"deadbeef".repeat(11)}`,
      "0x1d8bfDC5D46DC4f61D6b6115972536eBE6A8854C",
    ],
    [Address.zero, zeros, "0x", "0xE33C0C7F7df4809055C3ebA6c09CFe4BaF1BD9e0"],
  ] as const)("%s with %s and %s", ([creator, salt, initCode, expected]) =>
    Effect.gen(function* () {
      const from = yield* Address.make(creator);
      const initCodeHash = yield* Hash.keccak256Hex(initCode);
      const address = yield* Address.fromCreate2({ from, salt, initCodeHash });
      assert.strictEqual<string>(Address.checksum(address), expected);
    }),
  );

  it.effect.prop(
    "is what viem computes",
    [Hex.sized(20), Hex.sized(32), Schema.Uint8Array],
    ([hex, salt, initCode]) =>
      Effect.gen(function* () {
        const from = yield* Address.make(hex);
        assert.strictEqual<string>(
          yield* Address.fromCreate2({ from, salt, initCodeHash: Hash.keccak256(initCode) }),
          getCreate2Address({ from, salt, bytecodeHash: keccak256(initCode) }).toLowerCase(),
        );
      }),
  );

  it.effect("takes a salt of 32 bytes alone: a shorter one is padded in the open", () =>
    Effect.gen(function* () {
      const from = Address.zero;
      const initCodeHash = Hash.keccak256Utf8("");
      const error = yield* Effect.flip(Address.fromCreate2({ from, salt: "0x01", initCodeHash }));
      assert.strictEqual(error._tag, "HexError");
      assert.strictEqual(error.value, "0x01");
      assert.strictEqual(error.message, "Expected 32 bytes in salt, got 0x01");
      assert.strictEqual<string>(
        yield* Address.fromCreate2({ from, salt: Hex.padStart("0x01", 32), initCodeHash }),
        getCreate2Address({ from, salt: "0x01", bytecodeHash: initCodeHash }).toLowerCase(),
      );
      const unhashed = yield* Effect.flip(
        Address.fromCreate2({ from, salt: zeros, initCodeHash: "0x6000" }),
      );
      assert.include(unhashed.message, "Expected 32 bytes in initCodeHash");
    }),
  );
});
