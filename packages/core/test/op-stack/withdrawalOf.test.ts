import { assert, describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { base } from "../../src/chains.ts";
import { Abi, type Address, Hash, type Hex, Transport } from "../../src/index.ts";
import { Withdrawal } from "../../src/op-stack.ts";
import { portalLog } from "./deposits.ts";

const PASSER = "0x4200000000000000000000000000000000000016" as Address.Address;
const sender = "0x00000000000000000000000000000000000000a1" as Address.Address;
const target = "0x00000000000000000000000000000000000000b2" as Address.Address;
const word = (value: bigint | string) =>
  `0x${BigInt(value).toString(16).padStart(64, "0")}` as Hash.Hash;

const MESSAGE = [
  Abi.uint256,
  Abi.address,
  Abi.address,
  Abi.uint256,
  Abi.uint256,
  Abi.bytes,
] as const;

/** What a node of Base says of a withdrawal of 5 wei, under the hash it is given. */
const said = (hashOf: (message: Hex.Hex) => Hash.Hash) =>
  Effect.gen(function* () {
    const message = yield* Abi.encode(MESSAGE, [1n, sender, target, 5n, 90_000n, "0x"]);
    const data = yield* Abi.encode(
      [Abi.uint256, Abi.uint256, Abi.bytes, Abi.bytes32],
      [5n, 90_000n, "0x", hashOf(message)],
    );
    const topics = [Withdrawal.MessagePassed.topic, word(1n), word(sender), word(target)] as const;
    return { ...portalLog, address: PASSER, topics, data, blockTimestamp: 1n };
  });

const of = (hashOf: (message: Hex.Hex) => Hash.Hash) =>
  Effect.flatMap(said(hashOf), (log) => Withdrawal.of(base, { logs: [log] })).pipe(
    Effect.provideService(
      Transport.Transport,
      Transport.Transport.of({ request: () => Effect.succeed(`0x${base.id.toString(16)}`) }),
    ),
  );

describe("Withdrawal.of", () => {
  it.effect("gives a withdrawal under the hash of its message, and reads back from its JSON", () =>
    Effect.gen(function* () {
      const [withdrawal] = yield* of((message) =>
        Hash.keccak256(Buffer.from(message.slice(2), "hex")),
      );
      assert(withdrawal !== undefined);
      assert.strictEqual(withdrawal.value, 5n);
      const read = yield* Withdrawal.fromJson(base, Withdrawal.toJson(withdrawal));
      assert.deepStrictEqual(read, Option.some(withdrawal));
    }),
  );

  it.effect("fails when the node says it under another hash", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(of(() => word(7n)));
      assert(error._tag === "TransportError");
      assert.strictEqual(error.reason._tag, "MalformedResponse");
    }),
  );
});
