import { readFileSync } from "node:fs";
import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { type Hex as ViemHex, keccak256, serializeBlockHeader } from "viem";
import type { Hash } from "../../src/index.ts";
import { Block } from "../../src/rpc.ts";

type Wire = Readonly<Record<string, unknown>>;

/** Headers as the nodes of real chains wrote them: at each fork, and of December 2026. */
const headers: {
  readonly right: Readonly<Record<string, Wire>>;
  /** Of chains whose headers have fields of their own, or not all of those of Ethereum. */
  readonly refused: Readonly<Record<string, Wire>>;
} = JSON.parse(readFileSync(new URL("../fixtures/headers.json", import.meta.url), "utf8"));

const read = Schema.decodeUnknownSync(Block.headerSchema);
const right = Object.entries(headers.right).map(
  ([name, wire]) => [name, wire, read(wire)] as const,
);
const of = (name: string): Block.Header => read(headers.right[name] ?? headers.refused[name]);

/** Why a header is refused for its own hash, or for another one. */
const refused = (header: Block.Header, hash = header.hash!) =>
  Effect.map(Effect.flip(Block.verify(header, hash)), (error) => {
    assert.instanceOf(error, Block.Invalid);
    assert.include(error.message, hash);
    return error.reason;
  });

/** The fields that a hash is not of, or that say it. */
const beside = ["hash", "size", "totalDifficulty"];

describe("the check of a header against a hash", () => {
  it("takes a header or a block, and gives a header whose fields are all there", () => {
    expectTypeOf(Block.verify).toEqualTypeOf<
      (header: Block.Header, trusted: Hash.Hash) => Effect.Effect<Block.Verified, Block.Invalid>
    >();
    expectTypeOf<Block.Block>().toExtend<Block.Header>();
    expectTypeOf<Block.Verified>().toExtend<Block.Header>();
    expectTypeOf<Block.Verified["number"]>().toEqualTypeOf<bigint>();
    // every field of a header is one or the other: a new one has to be put in its place
    expectTypeOf<Exclude<keyof Block.Header, keyof Block.Verified>>().toEqualTypeOf<
      "size" | "totalDifficulty"
    >();
  });

  it.effect.each(right)(
    "gives back the header of %s, and nothing its hash is not of",
    ([, wire, header]) =>
      Effect.gen(function* () {
        const verified = yield* Block.verify(header, wire["hash"] as Hash.Hash);
        const { size: _, totalDifficulty: __, ...covered } = header;
        assert.deepStrictEqual(verified, covered as Block.Verified);
        // the hash it says of itself is not looked at
        const renamed = { ...header, hash: header.parentHash };
        assert.deepStrictEqual(yield* Block.verify(renamed, header.hash!), verified);
      }),
  );

  it.effect("refuses a header with any one of its fields changed", () =>
    Effect.gen(function* () {
      for (const [name, , header] of right) {
        for (const [field, value] of Object.entries(header)) {
          if (beside.includes(field)) continue;
          const changed =
            typeof value === "bigint"
              ? value + 1n
              : field === "extraData"
                ? `${value as string}00`
                : `${(value as string).slice(0, -1)}${(value as string).endsWith("1") ? "2" : "1"}`;
          const reason = yield* refused({ ...header, [field]: changed }, header.hash!);
          assert.strictEqual(reason._tag, "OtherHash", `${name}, ${field}`);
        }
      }
    }),
  );

  it.effect("refuses a header without one of its fields, or with one that is not its own", () =>
    Effect.gen(function* () {
      const latest = of("sepolia latest");
      const fields = Object.keys(latest).filter((field) => !beside.includes(field));
      assert.strictEqual(fields.length, 23);
      for (const field of fields) {
        for (const none of [undefined, null]) {
          const reason = yield* refused({ ...latest, [field]: none }, latest.hash!);
          // without its last one, it is a header of the fork before
          if (field === "slotNumber") assert.strictEqual(reason._tag, "OtherHash");
          else assert.deepStrictEqual(reason, { _tag: "Missing", field });
        }
      }
      // a zero is a field, and an absent one is none
      const paris = of("mainnet paris");
      const withdrawalsRoot = latest.withdrawalsRoot!;
      for (const more of [{ withdrawalsRoot }, { withdrawalsRoot, blobGasUsed: 0n }]) {
        assert.strictEqual((yield* refused({ ...paris, ...more }))._tag, "OtherHash");
      }
    }),
  );

  it.effect("refuses the header of another block", () =>
    Effect.gen(function* () {
      const reason = yield* refused(of("mainnet cancun"), of("mainnet prague").hash!);
      assert.deepStrictEqual(reason, { _tag: "OtherHash", hash: of("mainnet cancun").hash! });
    }),
  );

  it.effect("refuses the headers of a chain that has fields of its own, and says so", () =>
    Effect.gen(function* () {
      // Celo before it was a rollup had another consensus, and no uncles
      const celo = yield* refused(of("celo first"));
      assert.deepStrictEqual(celo, { _tag: "Missing", field: "sha3Uncles" });
      // Avalanche has the gas of blobs and no withdrawals
      const gap = yield* refused(of("avalanche latest"));
      assert.deepStrictEqual(gap, { _tag: "Missing", field: "withdrawalsRoot" });
      // Berachain hashes the key of who proposed the block before, and Gnosis hashed a signature
      for (const name of ["berachain latest", "gnosis aura"]) {
        const error = yield* Effect.flip(Block.verify(of(name), of(name).hash!));
        assert.strictEqual(error.reason._tag, "OtherHash");
        assert.include(error.message, "a field that this version of ethect does not know");
      }
    }),
  );

  it.effect("refuses what no header can hold, and does not read it as something else", () =>
    Effect.gen(function* () {
      const latest = of("mainnet genesis");
      const wrong: ReadonlyArray<readonly [keyof Block.Header, unknown]> = [
        // a zero is written as no byte, and so would be a negative
        ["gasUsed", -5n],
        ["difficulty", 1n << 256n],
        ["number", 0],
        ["gasLimit", "0x1388"],
        ["parentHash", "0x"],
        ["stateRoot", `${latest.stateRoot}00`],
        ["miner", `0x${"00".repeat(21)}`],
        ["logsBloom", "0x00"],
        ["nonce", "0x42"],
        ["extraData", "0x1"],
        ["extraData", "0xzz"],
        ["mixHash", 7],
        ["transactionsRoot", { toString: () => latest.transactionsRoot }],
      ];
      for (const [field, value] of wrong) {
        const reason = yield* refused({ ...latest, [field]: value } as Block.Header);
        assert.deepStrictEqual(reason, { _tag: "Malformed", field }, String(value));
      }
    }),
  );

  it.effect("refuses a pending block", () =>
    Effect.gen(function* () {
      const pending = { ...of("mainnet latest"), hash: null, nonce: undefined, miner: null };
      const reason = yield* refused(pending as unknown as Block.Header, of("mainnet latest").hash!);
      assert.deepStrictEqual(reason, { _tag: "Missing", field: "miner" });
    }),
  );

  it.effect("takes a hash in any case", () =>
    Effect.gen(function* () {
      const header = of("base latest");
      const upper = `0x${header.hash!.slice(2).toUpperCase()}` as Hash.Hash;
      assert.strictEqual((yield* Block.verify(header, upper)).hash, header.hash);
    }),
  );

  it.effect("gives the hash viem gives, for headers of any fork with any values", () =>
    Effect.gen(function* () {
      let seed = 7;
      const next = () => (seed = (seed * 48_271) % 2_147_483_647);
      const hex = (size: number) =>
        `0x${Array.from({ length: size }, () => (next() % 256).toString(16).padStart(2, "0")).join("")}` as ViemHex;
      // zero and the edges of a byte come often
      const uint = () =>
        [0n, 1n, 127n, 128n, 255n, 256n, BigInt(hex(8)), BigInt(hex(32))][next() % 8]!;
      const forks = [0, 1, 2, 5, 6, 8];
      for (let round = 0; round < 300; round++) {
        const later = Object.entries({
          baseFeePerGas: uint(),
          withdrawalsRoot: hex(32),
          blobGasUsed: uint(),
          excessBlobGas: uint(),
          parentBeaconBlockRoot: hex(32),
          requestsHash: hex(32),
          blockAccessListHash: hex(32),
          slotNumber: uint(),
        }).slice(0, forks[round % forks.length]);
        const header = {
          parentHash: hex(32),
          sha3Uncles: hex(32),
          miner: hex(20),
          stateRoot: hex(32),
          transactionsRoot: hex(32),
          receiptsRoot: hex(32),
          logsBloom: hex(256),
          difficulty: uint(),
          number: uint(),
          gasLimit: uint(),
          gasUsed: uint(),
          timestamp: uint(),
          extraData: hex(next() % 70),
          mixHash: hex(32),
          nonce: hex(8),
          ...Object.fromEntries(later),
        };
        const hash = keccak256(serializeBlockHeader(header)) as Hash.Hash;
        const given = { ...header, hash: null } as unknown as Block.Header;
        const expected = { ...header, hash } as unknown as Block.Verified;
        assert.deepStrictEqual(yield* Block.verify(given, hash), expected);
      }
    }),
  );
});
