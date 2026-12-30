import { assert, describe, it } from "@effect/vitest";
import { Effect, Option, Result, Schema } from "effect";
import {
  concat,
  createPublicClient,
  custom,
  encodeAbiParameters,
  type Hex,
  keccak256,
  parseAbiParameters,
  toHex,
} from "viem";
import { buildProveWithdrawal, getWithdrawalHashStorageSlot } from "viem/op-stack";
import { base, optimism } from "../../src/chains.ts";
import { Address, type Hash, Transport } from "../../src/index.ts";
import { Withdrawal } from "../../src/op-stack.ts";
import { Proof } from "../../src/rpc.ts";
import * as Bytes from "../../src/crypto/bytes.ts";
import * as Rlp from "../../src/crypto/Rlp.ts";
import * as Trie from "../../src/crypto/Trie.ts";
import * as MockChain from "../harness/mockChain.ts";
import { listOf, nested } from "../harness/nested.ts";
import { packed, pathOf, trie } from "../harness/trie.ts";

it("Withdrawal.retry asks for twice the gas, and never for more than a transaction may have", () => {
  const undelivered = {
    messageHash: `0x${"cc".repeat(32)}` as Hash.Hash,
    messenger: base.opStack.portal,
    data: "0x1234",
  } as const;
  const gasFor = (gas: bigint) => Withdrawal.retry({ ...undelivered, gas }).fields.gas;
  assert.strictEqual(gasFor(200_000n), 400_000n);
  assert.strictEqual(gasFor(8_388_608n), 16_777_216n);
  assert.strictEqual(gasFor(8_388_609n), 16_777_216n);
  assert.strictEqual(gasFor(30_000_000n), 16_777_216n);
});

it("Withdrawal.ProofInvalid is the class `prove` fails with, that of `Proof.verify`", () => {
  assert.strictEqual(Withdrawal.ProofInvalid, Proof.Invalid);
});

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

/** What reading a text fails with. */
const unread = (stored: string) => Effect.flip(Withdrawal.fromJson(base, stored));

describe("a withdrawal, stored", () => {
  it.effect(
    "comes back as it was, and is text a server reads: addresses in EIP-55, numbers in hex",
    () =>
      Effect.gen(function* () {
        const text = Withdrawal.toJson(withdrawal);
        assert.deepStrictEqual(yield* Withdrawal.fromJson(base, text), Option.some(withdrawal));
        assert.include(JSON.parse(text), {
          chainId: 8453,
          sender: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
          value: "0x2386f26fc10000",
        });
      }),
  );

  it.effect("is read by the next versions: the text of today, and one that says more", () =>
    Effect.gen(function* () {
      // written on 2026-12-30: it stays as it is, since programs have such texts
      const written = `{"chainId":8453,"sourceId":1,"portal":"0x49048044D57e1C92A77f79988d21Fa8fAF74E97e","transactionHash":"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","blockNumber":"0x46ecfc9","timestamp":"0x6b2c49c3","nonce":"0x1000000000000000000000000000000000000000000000000000000000007","sender":"0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266","target":"0x70997970C51812dc3A010C7d01b50e0d17dc79C8","value":"0x2386f26fc10000","gasLimit":"0x186a0","data":"0x","hash":"0xf68e067114a18df5786e0cc966ca925701ad6f20a9e2d110b0a665f640013503"}`;
      assert.deepStrictEqual(yield* Withdrawal.fromJson(base, written), Option.some(withdrawal));
      const more = JSON.stringify({ version: 2, ...JSON.parse(written), note: "for the rent" });
      assert.deepStrictEqual(yield* Withdrawal.fromJson(base, more), Option.some(withdrawal));
    }),
  );

  it.effect(
    "is refused with a portal that is not the one of its chain: the hash says nothing of it",
    () =>
      Effect.gen(function* () {
        const forger = Address.makeUnsafe("0x00000000000000000000000000000000000000a1");
        const forged = Withdrawal.toJson({ ...withdrawal, portal: forger });
        const expected = base.opStack.portal;
        const changed = yield* unread(forged);
        assert.deepStrictEqual(changed.reason, { _tag: "OtherPortal", portal: forger, expected });
        assert.include(changed.message, forger);
        assert.include(changed.message, expected);

        // one of Base, read with another chain
        const text = Withdrawal.toJson(withdrawal);
        const elsewhere = yield* Effect.flip(Withdrawal.fromJson(optimism, text));
        assert.deepStrictEqual(elsewhere.reason, {
          _tag: "OtherPortal",
          portal: expected,
          expected: optimism.opStack.portal,
        });
      }),
  );

  it("is a field of data of one's own", () => {
    const Row = Schema.Struct({ user: Schema.String, withdrawal: Withdrawal.schema });
    const row = { user: "someone", withdrawal };
    const encoded = Schema.encodeSync(Row)(row);
    assert.deepStrictEqual(Schema.decodeUnknownSync(Row)(encoded), row);
  });

  it.effect("is none when nothing was stored, and a failure when something else was", () =>
    Effect.gen(function* () {
      const { hash: _, ...without } = JSON.parse(Withdrawal.toJson(withdrawal));
      for (const stored of [null, undefined]) {
        assert.deepStrictEqual(yield* Withdrawal.fromJson(base, stored), Option.none());
      }
      const cut = Withdrawal.toJson(withdrawal).slice(0, -1);
      for (const stored of [
        "",
        "{",
        "[]",
        "{}",
        "null",
        cut,
        withdrawal.hash,
        JSON.stringify(without),
      ]) {
        const error = yield* unread(stored);
        assert.strictEqual(error.reason._tag, "Unreadable", stored);
        assert.include(error.message, "The text that was stored is no withdrawal");
        assert.include(error.message, "Withdrawal.of");
      }
    }),
  );

  it.effect("is a failure once its message was edited: the hash is of another one", () =>
    Effect.gen(function* () {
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
        assert.strictEqual((yield* unread(edited)).reason._tag, "Unreadable", key);
      }
      // more than 256 bits: no message holds it
      const beyond = JSON.stringify({ ...stored, value: `0x1${"0".repeat(64)}` });
      assert.strictEqual((yield* unread(beyond)).reason._tag, "Unreadable");
      // it is written all the same, whatever it is
      assert.include(Withdrawal.toJson({ ...withdrawal, value: 1n }), withdrawal.hash);
      assert.include(Withdrawal.toJson({ ...withdrawal, value: -5n }), '"value":"-0x5"');
      const loops: Record<string, unknown> = { ...withdrawal, value: 1n };
      loops["value"] = loops;
      const text = Withdrawal.toJson(loops as unknown as Withdrawal.Withdrawal);
      assert.strictEqual((yield* unread(text)).reason._tag, "Unreadable");
    }),
  );
});

describe("a game about a time", () => {
  /** The block whose state is asked for, and the blocks that were read to find it. */
  const asked = (timestamp: bigint, instead: (tag: string) => unknown = () => undefined) =>
    Effect.gen(function* () {
      const chain = MockChain.make({ length: 400, blockTime: 2, chainId: 8453 });
      const read: Array<string> = [];
      let proof: unknown;
      const game: Withdrawal.Game = {
        index: 5n,
        address: withdrawal.sender,
        type: 0,
        root: `0x${"de".repeat(32)}` as Hash.Hash,
        at: { _tag: "Timestamp", timestamp },
      };
      const started = { ...withdrawal, blockNumber: 100n, timestamp: 200n };
      const failure = yield* Withdrawal.prove(started, [game]).pipe(
        Effect.flip,
        Effect.provideService(Transport.Transport, {
          request: (method, params) => {
            const [first, , block] = params as ReadonlyArray<string>;
            if (method === "eth_getProof") {
              proof = block;
              return Effect.succeed(null);
            }
            if (method === "eth_getBlockByNumber") read.push(first!);
            const other = instead(first!);
            return other === undefined
              ? chain.transport.request(method, params)
              : Effect.succeed(other);
          },
        }),
      );
      return { failure: failure._tag, proof, read };
    });

  it.effect("asks for the state of the last block at that time, found in one look", () =>
    Effect.gen(function* () {
      const { proof, read } = yield* asked(501n);
      assert.strictEqual(proof, "0xfa");
      assert.deepStrictEqual(read, ["latest", "0xfa", "0xfb", "0xfa"]);
    }),
  );

  it.effect("waits while a later block could still be at that time", () =>
    Effect.gen(function* () {
      for (const timestamp of [798n, 799n, 5_000n]) {
        assert.deepStrictEqual(yield* asked(timestamp), {
          failure: "WithdrawalNoGame",
          proof: undefined,
          read: ["latest"],
        });
      }
      assert.strictEqual((yield* asked(797n)).proof, "0x18e");
    }),
  );

  it.effect("is of no use when that time is before the withdrawal", () =>
    Effect.gen(function* () {
      const { failure, proof, read } = yield* asked(199n);
      assert.strictEqual(failure, "WithdrawalNoGame");
      assert.isUndefined(proof);
      assert.deepStrictEqual(read, []);
      assert.strictEqual((yield* asked(200n)).proof, "0x64");
    }),
  );

  it.effect("is not looked for without end when the node gives one block for every number", () =>
    Effect.gen(function* () {
      const one = MockChain.make({ length: 400, blockTime: 2, chainId: 8453 }).wireAt(103);
      const { failure, proof, read } = yield* asked(501n, (tag) =>
        tag?.startsWith("0x") ? one : undefined,
      );
      assert.strictEqual(failure, "TransportError");
      assert.isUndefined(proof);
      assert.isAtMost(read.length, 3);
    }),
  );

  it.effect("fails with the node when it does not have the block", () =>
    Effect.gen(function* () {
      const { failure, proof } = yield* asked(501n, (tag) => (tag === "0xfa" ? null : undefined));
      assert.strictEqual(failure, "TransportError");
      assert.isUndefined(proof);
    }),
  );
});

describe("a storage proof whose leaf is inside of its last branch", () => {
  /** The trie of a value and of another one, whose path parts from its after `shared` digits. */
  const trieOf = (path: string, shared: number, held = 1) => {
    const other = ((Number.parseInt(path[shared]!, 16) + 5) % 16).toString(16);
    return trie([
      [path, Uint8Array.of(held)],
      [path.slice(0, shared) + other + "7".repeat(63 - shared), Uint8Array.of(1)],
    ]);
  };

  const key = getWithdrawalHashStorageSlot({ withdrawalHash: withdrawal.hash });
  /** The call that proves, with a game that claims a storage where the slot of it holds `held`. */
  const proving = (shared: number, held?: number) => {
    const { root, prove } = trieOf(pathOf(key), shared, held);
    const proof = prove(pathOf(key));
    const chain = MockChain.make({ length: 3, chainId: 8453 });
    const { hash } = chain.wireAt(1);
    // the version of the root that is claimed, and the state root of each block of the mock
    const zeros = `0x${"00".repeat(32)}` as const;
    const answer = {
      address: "0x4200000000000000000000000000000000000016",
      balance: "0x0",
      nonce: "0x1",
      codeHash: hash,
      storageHash: root,
      accountProof: [],
      storageProof: [{ key, value: "0x1", proof }],
    };
    const game: Withdrawal.Game = {
      index: 5n,
      address: withdrawal.sender,
      type: 0,
      root: keccak256(concat([zeros, zeros, root, hash] as Array<Hex>)) as Hash.Hash,
      at: { _tag: "Block", number: 1n },
    };
    const call = Withdrawal.prove(withdrawal, [game]).pipe(
      Effect.provideService(Transport.Transport, {
        request: (method, params) =>
          method === "eth_getProof"
            ? Effect.succeed(answer)
            : chain.transport.request(method, params),
      }),
    );
    return { call, proof };
  };

  // viem compares the path with its filler zero, and finds a leaf whose digits are odd in number
  it.effect("gets the entry viem adds", () =>
    Effect.gen(function* () {
      const withdrawalHash = `0x${"bb".repeat(32)}` as const;
      const key = getWithdrawalHashStorageSlot({ withdrawalHash });
      const { root, prove } = trieOf(pathOf(key), 20);
      const proof = prove(pathOf(key));
      const block = MockChain.make().wireAt(0);
      const client = createPublicClient({
        transport: custom({
          request: ({ method }) =>
            Promise.resolve(
              method === "eth_getProof"
                ? { storageHash: root, storageProof: [{ key, value: "0x1", proof }] }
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
      const found = Result.getOrThrow(Trie.slot(root, Bytes.fromDigits(key, 2), proof));
      assert.deepStrictEqual(built.withdrawalProof, found.nodes);
      assert.strictEqual(found.value, 1n);
    }),
  );

  // the portal reads each node from its own entry: without this one, the transaction fails
  it.effect.each([20, 21])("is an entry of its own in the call that proves: %s digits", (shared) =>
    Effect.gen(function* () {
      const { call, proof } = proving(shared);
      const leaf = Rlp.encode([packed(pathOf(key).slice(shared + 1), true), Uint8Array.of(1)]);
      assert.isBelow(leaf.length, 32);
      assert.deepStrictEqual((yield* call).data.args.at(-1), [...proof, toHex(leaf)]);
    }),
  );

  it.effect(
    "proves no withdrawal when it holds another value than 1, whatever the node wrote",
    () =>
      Effect.gen(function* () {
        const failure = yield* Effect.flip(proving(20, 2).call);
        assert(failure._tag === "WithdrawalNoGame");
        const tried = failure.games.map(({ index }) => index).join(", ");
        assert.strictEqual(
          failure.message,
          `None of the dispute games ${tried} claims the state the node of the L2 has with the withdrawal ${withdrawal.hash}`,
        );
      }),
  );
});

describe("a withdrawal the L2 undid", () => {
  const key = getWithdrawalHashStorageSlot({ withdrawalHash: withdrawal.hash });
  const zeros = `0x${"00".repeat(32)}` as const;
  const other: readonly [string, Uint8Array] = ["7".repeat(64), Uint8Array.of(1)];
  const withIt = trie([other, [pathOf(key), Uint8Array.of(1)]]);
  const withoutIt = trie([other]);

  /** A node of the L2 with a storage in each block, and in the latest one. What it is asked. */
  const proving = (
    states: Readonly<Record<number, typeof withIt>>,
    {
      startedIn = 1n,
      latest = zeros as Hex,
      cut = [] as ReadonlyArray<number>,
      lies = [] as ReadonlyArray<number>,
    } = {},
  ) => {
    const chain = MockChain.make({ length: 5, chainId: 8453 });
    const asked: Array<string> = [];
    const games = Object.entries(states).map(([number, { root }], index): Withdrawal.Game => {
      const { hash } = chain.wireAt(Number(number));
      return {
        index: BigInt(index),
        address: withdrawal.sender,
        type: 0,
        root: (lies.includes(Number(number))
          ? `0x${"de".repeat(32)}`
          : keccak256(concat([zeros, zeros, root, hash] as Array<Hex>))) as Hash.Hash,
        at: { _tag: "Block", number: BigInt(number) },
      };
    });
    const [first, ...others] = games;
    const call = Withdrawal.prove({ ...withdrawal, blockNumber: startedIn }, [
      first!,
      ...others,
    ]).pipe(
      Effect.provideService(Transport.Transport, {
        request: (method, params) => {
          asked.push(method);
          if (method === "eth_getStorageAt") {
            assert.deepStrictEqual(params, [
              "0x4200000000000000000000000000000000000016",
              key,
              "latest",
            ]);
            return Effect.succeed(latest);
          }
          if (method !== "eth_getProof") return chain.transport.request(method, params);
          const number = Number((params as ReadonlyArray<string>)[2]);
          const { root, prove } = states[number]!;
          const proof = prove(pathOf(key));
          return Effect.succeed({
            address: "0x4200000000000000000000000000000000000016",
            balance: "0x0",
            nonce: "0x1",
            codeHash: zeros,
            storageHash: root,
            accountProof: [],
            storageProof: [
              { key, value: "0x0", proof: cut.includes(number) ? proof.slice(0, -1) : proof },
            ],
          });
        },
      }),
    );
    return { call, asked };
  };

  it.effect("is a failure of its own: it says that it is gone, and not to wait", () =>
    Effect.gen(function* () {
      const { call } = proving({ 1: withoutIt });
      const undone = yield* Effect.flip(call);
      assert.instanceOf(undone, Withdrawal.Undone);
      assert.strictEqual(undone._tag, "WithdrawalUndone");
      assert.deepInclude(undone, {
        withdrawal: withdrawal.hash,
        transaction: withdrawal.transactionHash,
        without: 1n,
      });
      for (const said of [withdrawal.hash, withdrawal.transactionHash, "not on the L2 any more"]) {
        assert.include(undone.message, said);
      }
    }),
  );

  it.effect("is not one that is in a later game, nor in the latest block", () =>
    Effect.gen(function* () {
      // the transaction came again, in a later block than the first time
      const later = yield* proving({ 2: withoutIt, 4: withIt }).call;
      assert.strictEqual((later.data.args as ReadonlyArray<unknown>)[1], 1n);
      const { call } = proving({ 2: withoutIt }, { latest: `0x${"00".repeat(31)}01` });
      assert.strictEqual((yield* Effect.flip(call))._tag, "WithdrawalNoGame");
    }),
  );

  it.effect("is not one that a game is too early for, or that only a false claim is without", () =>
    Effect.gen(function* () {
      const early = proving({ 1: withoutIt }, { startedIn: 2n });
      assert.strictEqual((yield* Effect.flip(early.call))._tag, "WithdrawalNoGame");
      assert.notInclude(early.asked, "eth_getStorageAt");
      const lied = proving({ 1: withoutIt }, { lies: [1] });
      assert.strictEqual((yield* Effect.flip(lied.call))._tag, "WithdrawalNoGame");
      assert.notInclude(lied.asked, "eth_getStorageAt");
    }),
  );

  it.effect("is said before a proof of another game that does not hold", () =>
    Effect.gen(function* () {
      for (const cut of [1, 2]) {
        const { call } = proving({ 1: withoutIt, 2: withoutIt }, { cut: [cut] });
        assert.strictEqual((yield* Effect.flip(call))._tag, "WithdrawalUndone");
      }
    }),
  );
});

describe("a storage proof that nests lists deeper than a stack goes", () => {
  it.effect("is refused, and the failure names the node of the trie", () =>
    Effect.gen(function* () {
      const key = getWithdrawalHashStorageSlot({ withdrawalHash: withdrawal.hash });
      const path = pathOf(key);
      // a branch, with a leaf inside of it that is on the path and holds the lists
      const leaf = listOf(Rlp.encode(packed(path.slice(1), true)), nested(10_000));
      const branch = Array.from({ length: 17 }, (_, digit) =>
        digit === Number.parseInt(path[0]!, 16) ? leaf : Uint8Array.of(0x80),
      );
      const node = toHex(listOf(...branch));
      const chain = MockChain.make({ length: 3, chainId: 8453 });
      const { hash } = chain.wireAt(1);
      // the version of the root that is claimed, and the state root of each block of the mock
      const zeros = `0x${"00".repeat(32)}` as const;
      const answer = {
        address: "0x4200000000000000000000000000000000000016",
        balance: "0x0",
        nonce: "0x1",
        codeHash: hash,
        storageHash: keccak256(node),
        accountProof: [],
        storageProof: [{ key, value: "0x1", proof: [node] }],
      };
      const game: Withdrawal.Game = {
        index: 5n,
        address: withdrawal.sender,
        type: 0,
        root: keccak256(concat([zeros, zeros, keccak256(node), hash] as Array<Hex>)) as Hash.Hash,
        at: { _tag: "Block", number: 1n },
      };
      const failure = yield* Withdrawal.prove(withdrawal, [game]).pipe(
        Effect.flip,
        Effect.provideService(Transport.Transport, {
          request: (method, params) =>
            method === "eth_getProof"
              ? Effect.succeed(answer)
              : chain.transport.request(method, params),
        }),
      );
      assert.strictEqual(failure._tag, "ProofInvalid");
      assert.include(failure.message, "its node 1 is not RLP");
    }),
  );
});
