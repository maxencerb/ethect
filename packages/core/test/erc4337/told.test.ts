/**
 * What a bundler and a node answer about another operation than the one they were asked for, or
 * from another chain. It says nothing of this one: neither that it ran, nor that it is over, nor
 * that somebody has it.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { type Kept, statusOf } from "../../src/erc4337/account/status.ts";
import { RAN } from "../../src/erc4337/operation/logs.ts";
import { given, sent } from "../../src/erc4337/operation/send.ts";
import { hash } from "../../src/erc4337/operation/hash.ts";
import { Bundler, EntryPoint, type SmartAccount, type UserOperation } from "../../src/erc4337.ts";
import { type Address, Hash, type Hex, RpcError, Transport, type Tx } from "../../src/index.ts";
import * as Bounded from "../../src/internal/bounded.ts";
import { now } from "../../src/internal/now.ts";

const entryPoint = EntryPoint.v07;
const sender = `0x${"a1".repeat(20)}` as Address.Address;
const stranger = `0x${"b2".repeat(20)}` as Address.Address;
const mine = Hash.keccak256Utf8("mine");
const theirs = Hash.keccak256Utf8("theirs");
const bundle = Hash.keccak256Utf8("bundle");
const block = Hash.keccak256Utf8("block");

const word = (value: bigint) => value.toString(16).padStart(64, "0");
const topic = (address: Address.Address): Hex.Hex => `0x${word(BigInt(address))}`;

/** The block of the bundle, which the chain has. */
const block100 = {
  number: "0x64",
  hash: block,
  parentHash: `0x${"22".repeat(32)}`,
  sha3Uncles: `0x${"33".repeat(32)}`,
  miner: stranger,
  stateRoot: `0x${"44".repeat(32)}`,
  transactionsRoot: `0x${"55".repeat(32)}`,
  receiptsRoot: `0x${"66".repeat(32)}`,
  logsBloom: `0x${"00".repeat(256)}`,
  gasLimit: "0x1c9c380",
  gasUsed: "0x0",
  timestamp: "0x1",
  extraData: "0x",
  mixHash: `0x${"77".repeat(32)}`,
  nonce: "0x0000000000000000",
  size: "0x1",
  transactions: [],
  uncles: [],
};

/** The receipt of a bundle, as a node writes it, in which an operation succeeded. */
const receiptOf = (operation: Hash.Hash, transactionHash = bundle) => ({
  transactionHash,
  transactionIndex: "0x0",
  blockHash: block,
  blockNumber: "0x64",
  from: stranger,
  to: entryPoint.address,
  cumulativeGasUsed: "0x1",
  gasUsed: "0x1",
  effectiveGasPrice: "0x1",
  contractAddress: null,
  logs: [
    {
      address: entryPoint.address,
      topics: [RAN, operation, topic(sender), topic(stranger)],
      data: `0x${word(3n)}${word(1n)}${word(1n)}${word(1n)}`,
      blockHash: block,
      blockNumber: "0x64",
      transactionHash,
      transactionIndex: "0x0",
      logIndex: "0x0",
    },
  ],
  logsBloom: `0x${"00".repeat(256)}`,
  status: "0x1",
  type: "0x2",
});

/** What a bundler says of an operation that ran. */
const saidOf = (userOpHash: Hash.Hash) => ({
  userOpHash,
  entryPoint: entryPoint.address,
  sender,
  nonce: "0x3",
  actualGasCost: "0x1",
  actualGasUsed: "0x1",
  success: true,
  logs: [],
  receipt: receiptOf(userOpHash),
});

const wire = {
  sender: sender as string,
  nonce: "0x3",
  callData: "0x",
  callGasLimit: "0x1",
  verificationGasLimit: "0x1",
  preVerificationGas: "0x1",
  maxFeePerGas: "0x1",
  maxPriorityFeePerGas: "0x1",
  signature: "0x",
};

/** An operation that a bundler has, and that is in no block. */
const held = (operation = wire, at: string = entryPoint.address) => ({
  userOperation: operation,
  entryPoint: at,
  blockNumber: null,
  blockHash: null,
  transactionHash: null,
});

/** What a method answers with. An error is what it fails with. */
type Answers = Record<string, unknown>;

const answering = (answers: Answers): Transport.Transport["Service"] => ({
  request: (method) =>
    method in answers
      ? answers[method] instanceof RpcError.RpcError
        ? Effect.fail(answers[method])
        : Effect.succeed(answers[method])
      : Effect.die(new Error(`nobody answers ${method}`)),
});

/** A bundler, and a node on which the nonce of the operation is not used. */
const world = (bundler: Answers, node: Answers = {}) =>
  Layer.merge(
    Layer.succeed(Bundler.Bundler)({
      transport: answering({
        eth_getUserOperationReceipt: null,
        eth_getUserOperationByHash: null,
        pimlico_getUserOperationStatus: { status: "not_found", transactionHash: null },
        ...bundler,
      }),
      chainId: 1,
      fees: Effect.succeed({ maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }),
    }),
    Layer.succeed(Transport.Transport)(
      answering({
        eth_blockNumber: "0x64",
        eth_call: `0x${word(3n)}`,
        eth_getTransactionReceipt: null,
        eth_getBlockByNumber: block100,
        eth_getLogs: [],
        ...node,
      }),
    ),
  );

const handle: Tx.Handle = { _tag: "Handle", kind: "erc4337", id: mine, from: sender, chainId: 1 };

/** Where the operation stands. `unknownFor`: for how long the bundler has not known it. */
const look = (unknownFor?: number) =>
  Effect.gen(function* () {
    const lane = { key: 0n, taken: true, next: 4n };
    const at = yield* now;
    const kept: Kept = {
      lanes: {
        flight: () => ({ nonce: 3n, lane, since: 100n, deploys: false }),
        settled: () => {},
      },
      over: () => {},
      unknown: new Map(
        unknownFor === undefined ? [] : [[mine, { times: 2, since: at - unknownFor }]],
      ),
      others: Bounded.make(8),
    };
    const account = { address: sender, entryPoint } as SmartAccount.SmartAccount;
    const status = yield* Effect.result(statusOf(account, kept, handle));
    return { status, isUnknown: kept.unknown.has(mine) };
  });

const tagOf = ({ status }: Effect.Success<ReturnType<typeof look>>) =>
  status._tag === "Success" ? status.success._tag : status.failure._tag;

/** A node on which another operation of the account used the nonce. */
const taken = (chainId: string): Answers => ({
  eth_chainId: chainId,
  eth_call: `0x${word(4n)}`,
  eth_getLogs: receiptOf(theirs).logs,
});

describe("Where an operation stands", () => {
  it.effect("is dropped when another operation used its nonce on its chain", () =>
    Effect.gen(function* () {
      assert.strictEqual(tagOf(yield* look()), "Dropped");
    }).pipe(Effect.provide(world({}, taken("0x1")))),
  );

  it.effect("is not dropped by what the account did on another chain", () =>
    Effect.gen(function* () {
      const { status } = yield* look();
      assert.isTrue(status._tag === "Failure" && status.failure._tag === "SignerError");
      if (status._tag === "Failure" && status.failure._tag === "SignerError") {
        assert.strictEqual(status.failure.reason._tag, "ChainMismatch");
      }
    }).pipe(Effect.provide(world({}, taken("0x2")))),
  );

  it.effect("is read from the receipt that the bundler names", () =>
    Effect.gen(function* () {
      assert.strictEqual(tagOf(yield* look()), "Included");
    }).pipe(
      Effect.provide(
        world(
          { eth_getUserOperationReceipt: saidOf(mine) },
          { eth_getTransactionReceipt: receiptOf(mine) },
        ),
      ),
    ),
  );

  it.effect("is not known from the receipt of another operation", () =>
    Effect.gen(function* () {
      // the bundler does not know this one: that is counted, for a wait to have an end
      assert.isTrue((yield* look()).isUnknown);
      const { status } = yield* look(180_000);
      assert.isTrue(status._tag === "Failure");
      if (status._tag === "Failure" && status.failure._tag === "SignerError") {
        assert.strictEqual(status.failure.reason._tag, "UnknownBatch");
      }
    }).pipe(
      Effect.provide(
        world(
          { eth_getUserOperationReceipt: saidOf(theirs) },
          { eth_getTransactionReceipt: receiptOf(theirs) },
        ),
      ),
    ),
  );

  it.effect("is not known from the receipt of another transaction", () =>
    Effect.gen(function* () {
      assert.strictEqual(tagOf(yield* look()), "Pending");
    }).pipe(
      Effect.provide(
        world(
          { eth_getUserOperationReceipt: saidOf(mine) },
          { eth_getTransactionReceipt: receiptOf(mine, theirs) },
        ),
      ),
    ),
  );

  it.effect("is on its way while the bundler has it", () =>
    Effect.gen(function* () {
      const found = yield* look(180_000);
      assert.deepStrictEqual([tagOf(found), found.isUnknown], ["Pending", false]);
    }).pipe(Effect.provide(world({ eth_getUserOperationByHash: held() }))),
  );

  for (const [what, answer] of [
    ["of another account", held({ ...wire, sender: stranger })],
    ["with another nonce", held({ ...wire, nonce: "0x4" })],
    ["for another entry point", held(wire, EntryPoint.v08.address)],
  ] as const) {
    it.effect(`is not said by a bundler that gives an operation ${what}`, () =>
      Effect.gen(function* () {
        const { status, isUnknown } = yield* look(180_000);
        // it is neither on its way there nor forgotten: nobody said anything
        assert.isTrue(status._tag === "Failure" && status.failure._tag === "TransportError");
        assert.isTrue(isUnknown);
      }).pipe(Effect.provide(world({ eth_getUserOperationByHash: answer }))),
    );
  }
});

describe("A send", () => {
  const operation: UserOperation.UserOperation = {
    sender,
    nonce: 3n,
    callData: "0x",
    callGasLimit: 1n,
    verificationGasLimit: 1n,
    preVerificationGas: 1n,
    maxFeePerGas: 1n,
    maxPriorityFeePerGas: 1n,
    signature: "0x",
  };
  const own = Effect.runSync(hash(operation, { entryPoint, chainId: 1 }));

  for (const [what, answer, isTaken] of [
    ["is sure when the bundler gives the hash of the operation", own, true],
    ["is in doubt when the bundler gives the hash of another one", theirs, false],
  ] as const) {
    it.effect(what, () =>
      Effect.gen(function* () {
        const { hash, doubt } = yield* sent(entryPoint, operation);
        // who waits follows the operation that was signed, whatever the bundler calls it
        assert.deepStrictEqual([hash, doubt], [own, !isTaken]);
        assert.strictEqual(yield* given(entryPoint, operation), isTaken);
      }).pipe(Effect.provide(world({ eth_sendUserOperation: answer }))),
    );
  }

  const refused = RpcError.fromWire({ code: -32500, message: "AA25 invalid account nonce" });
  for (const [what, chainId, doubted] of [
    ["is refused when another operation used its nonce on its chain", "0x1", undefined],
    // it may have run: whoever is told of a refusal signs again
    ["is in doubt when the node that says so is on another chain", "0x2", true],
  ] as const) {
    it.effect(what, () =>
      Effect.gen(function* () {
        const { doubt } = yield* sent(entryPoint, operation).pipe(
          Effect.catchTag("UserOperationRefused", () => Effect.succeed({ doubt: undefined })),
        );
        assert.strictEqual(doubt, doubted);
      }).pipe(
        Effect.provide(
          world({ eth_sendUserOperation: refused }, { ...taken(chainId), eth_getBalance: "0x0" }),
        ),
      ),
    );
  }
});
