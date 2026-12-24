import { assert, describe, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";
import {
  concat,
  createPublicClient,
  custom,
  encodeAbiParameters,
  type Hex as Digits,
  keccak256,
  parseAbiParameters,
  toHex,
  toRlp,
} from "viem";
import { buildProveWithdrawal, getWithdrawalHashStorageSlot } from "viem/op-stack";
import { base } from "../../src/chains.ts";
import * as Bytes from "../../src/crypto/bytes.ts";
import * as Rlp from "../../src/crypto/Rlp.ts";
import { Address, type Hash, type Hex, Transport } from "../../src/index.ts";
import { Withdrawal } from "../../src/op-stack.ts";
import { lastBlockAt } from "../../src/op-stack/withdrawal/blocks.ts";
import { unfolded } from "../../src/op-stack/withdrawal/proof.ts";
import * as MockChain from "../harness/mockChain.ts";
import { listOf, nested } from "../harness/nested.ts";

const withdrawal: Withdrawal.Withdrawal = {
  chainId: 8453,
  sourceId: 1,
  portal: base.opStack.portal,
  transactionHash: `0x${"aa".repeat(32)}` as Hash.Hash,
  blockNumber: 74_371_017n,
  timestamp: 1_798_064_579n,
  nonce: (1n << 240n) + 7n,
  sender: Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"),
  target: Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"),
  value: 10n ** 16n,
  gasLimit: 100_000n,
  data: "0x",
  // of the message above, as Solidity makes it: keccak256(abi.encode(...))
  hash: keccak256(
    encodeAbiParameters(parseAbiParameters("uint256, address, address, uint256, uint256, bytes"), [
      (1n << 240n) + 7n,
      "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
      10n ** 16n,
      100_000n,
      "0x",
    ]),
  ) as Hash.Hash,
};

describe("a withdrawal, stored", () => {
  it("comes back as it was, and is text a server reads: addresses in EIP-55, numbers in hex", () => {
    const text = Withdrawal.toJson(withdrawal);
    assert.deepStrictEqual(Withdrawal.fromJson(text), Option.some(withdrawal));
    assert.include(JSON.parse(text), {
      chainId: 8453,
      sender: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      value: "0x2386f26fc10000",
    });
  });

  it("is a field of data of one's own", () => {
    const Row = Schema.Struct({ user: Schema.String, withdrawal: Withdrawal.schema });
    const row = { user: "someone", withdrawal };
    const encoded = Schema.encodeSync(Row)(row);
    assert.deepStrictEqual(Schema.decodeUnknownSync(Row)(encoded), row);
  });

  it("is none when nothing was stored, or something else", () => {
    const { hash: _, ...without } = JSON.parse(Withdrawal.toJson(withdrawal));
    for (const stored of [null, undefined, "", "{", "[]", "{}", JSON.stringify(without)]) {
      assert.deepStrictEqual(Withdrawal.fromJson(stored), Option.none());
    }
  });

  it("is none once its message was edited: the hash is of another one", () => {
    const stored = JSON.parse(Withdrawal.toJson(withdrawal));
    const edits = {
      nonce: "0x8",
      sender: stored.target,
      target: stored.sender,
      value: "0x1",
      gasLimit: "0x1",
      data: "0x00",
      hash: `0x${"bb".repeat(32)}`,
    };
    for (const [key, value] of Object.entries(edits)) {
      const edited = JSON.stringify({ ...stored, [key]: value });
      assert.deepStrictEqual(Withdrawal.fromJson(edited), Option.none(), key);
    }
    // more than 256 bits: no message holds it
    const beyond = JSON.stringify({ ...stored, value: `0x1${"0".repeat(64)}` });
    assert.deepStrictEqual(Withdrawal.fromJson(beyond), Option.none());
    // it is written all the same, whatever it is
    assert.include(Withdrawal.toJson({ ...withdrawal, value: 1n }), withdrawal.hash);
  });
});

/** A node with a block at each of these times, in seconds. */
const nodeAt = (times: ReadonlyArray<number>) => {
  const mock = MockChain.make();
  let asked = 0;
  const transport = Transport.Transport.of({
    request: (method, params) =>
      Effect.sync(() => {
        assert.strictEqual(method, "eth_getBlockByNumber");
        asked++;
        const [tag] = params as ReadonlyArray<string>;
        const number = tag === "latest" ? times.length - 1 : Number(tag);
        const time = times[number];
        if (time === undefined) return null;
        const block = { ...mock.wireAt(0), number: `0x${number.toString(16)}` };
        return { ...block, timestamp: `0x${time.toString(16)}` };
      }),
  });
  return { transport, asked: () => asked };
};

describe("the block of the L2 at a time", () => {
  /** The last block at a time or before it, from the first one. */
  const search = (times: ReadonlyArray<number>, time: number) =>
    Effect.gen(function* () {
      const node = nodeAt(times);
      const number = yield* lastBlockAt(BigInt(time), {
        number: 0n,
        timestamp: BigInt(times[0]!),
      }).pipe(Effect.provideService(Transport.Transport, node.transport));
      return { number, asked: node.asked() };
    });

  it.effect("is the last one at that second or before it, whatever the pace of the chain", () =>
    Effect.gen(function* () {
      // paces met on the chains: two seconds, five blocks in a second, and a chain that stood still
      const paces = {
        steady: (index: number) => index * 2,
        fast: (index: number) => Math.floor(index / 5),
        changing: (index: number) =>
          index < 150 ? index * 2 : 300 + Math.floor((index - 150) / 5),
        stopped: (index: number) => index * 2 + (index > 120 ? 5_000 : 0),
      };
      for (const pace of Object.values(paces)) {
        const times = Array.from({ length: 300 }, (_, index) => 1_000 + pace(index));
        const last = times.at(-1)!;
        for (let time = times[0]!; time < last; time += 7) {
          const { number } = yield* search(times, time);
          const expected = times.findLastIndex((each) => each <= time);
          assert.strictEqual(number, BigInt(expected), `at ${time}`);
        }
      }
    }),
  );

  it.effect("is not known while a later block could still be at that time", () =>
    Effect.gen(function* () {
      const times = [1_000, 1_002, 1_004];
      assert.isUndefined((yield* search(times, 1_004)).number);
      assert.isUndefined((yield* search(times, 1_100)).number);
      assert.strictEqual((yield* search(times, 1_003)).number, 1n);
    }),
  );

  it.effect("takes one look on a steady chain: the latest block, then two at the place", () =>
    Effect.gen(function* () {
      const times = Array.from({ length: 5_000 }, (_, index) => 1_000 + index * 2);
      const { number, asked } = yield* search(times, 5_001);
      assert.strictEqual(number, 2_000n);
      assert.strictEqual(asked, 3);
    }),
  );
});

/**
 * A trie with two values, whose paths part after `shared` digits: an extension over what they
 * share, then a branch. The leaf of `path` is short enough to be written inside of the branch
 * when 8 digits or more are shared. `eth_getProof` gives these two nodes.
 */
const trieOf = (path: string, shared: number) => {
  /** The digits of a path in bytes, with the first digit of a leaf or of an extension before them. */
  const packed = (digits: string, leaf: boolean): Digits => {
    const mark = (leaf ? 2 : 0) + (digits.length % 2);
    return `0x${mark.toString(16)}${digits.length % 2 === 1 ? "" : "0"}${digits}`;
  };
  const leaf = [packed(path.slice(shared + 1), true), "0x01"] as const;
  const other = (Number.parseInt(path[shared]!, 16) + 5) % 16;
  const branch = Array.from({ length: 17 }, (_, digit) => {
    if (digit === 16) return "0x" as const;
    if (digit === other) return [packed("7".repeat(63 - shared), true), "0x01"] as const;
    return digit === Number.parseInt(path[shared]!, 16) ? leaf : ("0x" as const);
  });
  const last = toRlp(branch as never);
  const first = toRlp([packed(path.slice(0, shared), false), keccak256(last)]);
  return { proof: [first, last] as ReadonlyArray<Hex.Hex>, leaf: toRlp([...leaf]) };
};

describe("a storage proof whose leaf is inside of its last branch", () => {
  const slot = `0x${"5a".repeat(32)}` as Hex.Hex;
  const path = keccak256(slot).slice(2);

  // Both parities: an even path has a zero after its mark, which is no digit of it
  it.each([8, 9, 10, 11, 20, 21])("gets the leaf as an entry, %i digits down", (shared) => {
    const { proof, leaf } = trieOf(path, shared);
    assert.deepStrictEqual(unfolded(slot, proof), [...proof, leaf]);
  });

  // viem compares the path with its filler zero, and finds a leaf whose digits are odd in number
  it.effect("gets the entry viem adds", () =>
    Effect.gen(function* () {
      const withdrawalHash = `0x${"bb".repeat(32)}` as const;
      const key = getWithdrawalHashStorageSlot({ withdrawalHash });
      const { proof } = trieOf(keccak256(key).slice(2), 20);
      const block = MockChain.make().wireAt(0);
      const client = createPublicClient({
        transport: custom({
          request: ({ method }) =>
            Promise.resolve(
              method === "eth_getProof"
                ? { storageHash: slot, storageProof: [{ key: slot, value: "0x1", proof }] }
                : block,
            ),
        }),
      });
      const built = yield* Effect.promise(() =>
        buildProveWithdrawal(client, {
          account: withdrawal.sender,
          game: { index: 1n, l2BlockNumber: 1n, usesSuperRoots: false },
          withdrawal: { withdrawalHash },
        } as never),
      );
      assert.strictEqual(built.withdrawalProof.length, 3);
      assert.deepStrictEqual(built.withdrawalProof, unfolded(key, proof));
    }),
  );

  it("is left as it is when the leaf is a node of its own, or another one is inside", () => {
    const { proof } = trieOf(path, 10);
    // the proof of another slot, which this branch has no leaf for
    const elsewhere = `0x${"5b".repeat(32)}` as Hex.Hex;
    assert.deepStrictEqual(unfolded(elsewhere, proof), proof);
    const alone = [toRlp(["0x3123", "0x01"])];
    assert.deepStrictEqual(unfolded(slot, alone), alone);
    assert.deepStrictEqual(unfolded(slot, []), []);
    assert.deepStrictEqual(unfolded(slot, [concat(["0xff"])]), ["0xff"]);
  });
});

describe("a storage proof that nests lists deeper than a stack goes", () => {
  it.effect("goes into the call as the node wrote it", () =>
    Effect.gen(function* () {
      const key = getWithdrawalHashStorageSlot({ withdrawalHash: withdrawal.hash });
      const path = keccak256(key).slice(2);
      // a branch, with a leaf inside of it that is on the path and holds the lists
      const leaf = listOf(Rlp.encode(Bytes.fromDigits(`3${path.slice(1)}`)), nested(10_000));
      const branch = Array.from({ length: 17 }, (_, digit) =>
        digit === Number.parseInt(path[0]!, 16) ? leaf : Uint8Array.of(0x80),
      );
      const proof = [toHex(listOf(...branch))];
      const chain = MockChain.make({ length: 3, chainId: 8453 });
      const { hash } = chain.wireAt(1);
      // the version of the root that is claimed, and each root of the mock
      const zeros = `0x${"00".repeat(32)}` as const;
      const answer = {
        address: "0x4200000000000000000000000000000000000016",
        balance: "0x0",
        nonce: "0x1",
        codeHash: hash,
        storageHash: zeros,
        accountProof: [],
        storageProof: [{ key, value: "0x1", proof }],
      };
      const game: Withdrawal.Game = {
        index: 5n,
        address: withdrawal.sender,
        type: 0,
        root: keccak256(concat([zeros, zeros, zeros, hash] as Array<Digits>)) as Hash.Hash,
        at: { _tag: "Block", number: 1n },
      };
      const call = yield* Withdrawal.prove(withdrawal, [game]).pipe(
        Effect.provideService(Transport.Transport, {
          request: (method, params) =>
            method === "eth_getProof"
              ? Effect.succeed(answer)
              : chain.transport.request(method, params),
        }),
      );
      assert.deepStrictEqual(call.data.args.at(-1), proof);
    }),
  );
});
