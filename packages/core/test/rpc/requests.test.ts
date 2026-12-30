import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { Address, type Hex, Quantity, Transport } from "../../src/index.ts";
import { Anvil, Eth, Method, type StateOverride, Subscription, Wallet } from "../../src/rpc.ts";
import { word } from "../harness/contract.ts";
import { optional as absent } from "../../src/internal/schema.ts";
import * as Fixtures from "../harness/fixtures.ts";

const account = Address.zero;
const checksummed = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

/** A node that records the calls it gets and answers each with `answer`. */
const recording = (answer: unknown = "0x") => {
  const calls: Array<{ readonly method: string; readonly params: Transport.Params }> = [];
  const layer = Layer.succeed(Transport.Transport)({
    request: (method, params) => Effect.sync(() => (calls.push({ method, params }), answer)),
  });
  return { calls, run: Effect.provide(layer) };
};

/** The failure of a call that must not reach the node. */
const refused = <A, E>(call: Effect.Effect<A, E, Transport.Transport>) => {
  const { calls, run } = recording();
  return Effect.map(run(Effect.flip(call)), (error) => {
    assert.deepStrictEqual(calls, []);
    return error;
  });
};

// A value a caller passes is sent, or the call fails with a `CodecError`: it
// never goes missing between the call and the wire.
describe("what a call sends", () => {
  it.effect("hands a transaction read from a node back as a request, calldata included", () =>
    Effect.gen(function* () {
      const recorded = Fixtures.exchanges("eth_getTransactionByHash").find(
        ({ name }) => name === "eth_getTransactionByHash/get-legacy-input.io",
      )!.response.result as { readonly input: string };
      const transaction = (yield* Schema.decodeUnknownEffect(Eth.getTransactionByHash.result)(
        recorded,
      ))!;
      assert.isAbove(transaction.input!.length, 2);

      const { calls, run } = recording();
      yield* run(Eth.call(transaction, "latest"));
      yield* run(Eth.estimateGas(transaction).pipe(Effect.ignore));
      for (const { params } of calls) {
        assert.strictEqual((params as ReadonlyArray<{ input?: string }>)[0]!.input, recorded.input);
      }
      assert.strictEqual(calls.length, 2);
    }),
  );

  it.effect("asks for the hashes of a block's transactions when it is not told", () =>
    Effect.gen(function* () {
      const { calls, run } = recording(null);
      yield* run(Eth.getBlockByNumber("latest"));
      yield* run(Eth.getBlockByNumber(1n, undefined));
      yield* run(Eth.getBlockByNumber(1n, true));
      yield* run(Eth.getBlockByHash(word(1)));
      yield* run(Eth.getBlockByHash(word(1), true));
      // a node refuses the call with no flag: it is always sent
      assert.deepStrictEqual(
        calls.map(({ params }) => params),
        [
          ["latest", false],
          ["0x1", false],
          ["0x1", true],
          [word(1), false],
          [word(1), true],
        ],
      );
    }),
  );

  it.effect("sends a storage slot as 32 bytes, however short it was written", () =>
    Effect.gen(function* () {
      const { calls, run } = recording();
      yield* run(Eth.getStorageAt(account, "0x0"));
      yield* run(Eth.getStorageAt(account, "0x"));
      yield* run(Eth.getStorageAt(account, word(7)));
      yield* run(Eth.getProof(account, ["0x1", word(2)]).pipe(Effect.ignore));
      yield* run(Eth.getStorageValues({ [account]: ["0xa"] }).pipe(Effect.ignore));
      yield* run(Anvil.setStorageAt(account, "0x1", "0x2").pipe(Effect.ignore));
      assert.deepStrictEqual(
        calls.map(({ params }) => params),
        [
          [account, word(0)],
          [account, word(0)],
          [account, word(7)],
          [account, [word(1), word(2)]],
          [{ [account]: [word(10)] }],
          [account, word(1), word(2)],
        ],
      );
      // a slot is at most 32 bytes
      const tooLong: Hex.Hex = `0x${"00".repeat(33)}`;
      const error = yield* refused(Eth.getStorageAt(account, tooLong));
      assert.isTrue(error._tag === "CodecError" && error.on === "params");
    }),
  );

  it.effect("sends every slot of a state override, or fails", () =>
    Effect.gen(function* () {
      const { calls, run } = recording();
      const overrides: StateOverride.StateOverride = {
        [account]: { stateDiff: { "0x0": "0x1" }, state: { [word(2)]: word(3) } },
      };
      yield* run(Eth.call({ to: account }, "latest", overrides));
      assert.deepStrictEqual(calls[0]!.params, [
        { to: account },
        "latest",
        { [account]: { stateDiff: { [word(0)]: word(1) }, state: { [word(2)]: word(3) } } },
      ]);

      const notASlot = { [account]: { stateDiff: { slot0: word(1) } } } as never;
      const error = yield* refused(Eth.call({ to: account }, "latest", notASlot));
      assert.isTrue(error._tag === "CodecError" && error.on === "params");
      assert.include(error.message, `"slot0"`);
    }),
  );

  it.effect("writes every address in EIP-55: params, filters and the keys of records", () =>
    Effect.gen(function* () {
      const lower = yield* Address.make(checksummed);
      /** The params a call is sent with, to a node that answers `answer`. */
      const sent = <A, E>(call: Effect.Effect<A, E, Transport.Transport>, answer: unknown) => {
        const { calls, run } = recording(answer);
        return Effect.map(run(call), () => calls[0]?.params);
      };
      const overrides = { [lower]: { balance: 1n } };
      assert.deepStrictEqual(
        yield* sent(Eth.call({ from: lower, to: lower }, "latest", overrides), "0x"),
        [{ from: checksummed, to: checksummed }, "latest", { [checksummed]: { balance: "0x1" } }],
      );
      assert.deepStrictEqual(yield* sent(Eth.getBalance(lower, "latest"), "0x0"), [
        checksummed,
        "latest",
      ]);
      assert.deepStrictEqual(yield* sent(Eth.getLogs({ address: [lower, account] }), []), [
        { address: [checksummed, account] },
      ]);
      // an answer keyed by the checksum, as a node may send it back, reads as the address
      const { calls, run } = recording({ [checksummed]: [word(7)] });
      assert.deepStrictEqual(yield* run(Eth.getStorageValues({ [lower]: [word(0)] })), {
        [lower]: [word(7)],
      });
      assert.deepStrictEqual(calls[0]!.params, [{ [checksummed]: [word(0)] }]);
    }),
  );

  it.effect("fails on a key that is not one, rather than leave its entry out", () =>
    Effect.gen(function* () {
      for (const call of [
        // an account that is not in lowercase
        Eth.call({}, "latest", { [checksummed]: { balance: 1n } } as never),
        Eth.getStorageValues({ [checksummed]: [word(0)] } as never),
        // a chain that is not a number
        Wallet.getAssets({ account, assetFilter: { "eip155:1": [] } as never }),
      ]) {
        const error = yield* refused(
          call as Effect.Effect<unknown, Method.Error, Transport.Transport>,
        );
        assert.isTrue(error._tag === "CodecError" && error.on === "params");
        assert.include(error.message, "Unexpected key");
      }
    }),
  );

  it.effect("fails on an answer with a key that is not one, rather than read less", () =>
    Effect.gen(function* () {
      // One type for the three calls: what a checker infers from a union of
      // effects depends on the order it holds the union in.
      const answered: ReadonlyArray<
        readonly [Effect.Effect<unknown, Method.Error, Transport.Transport>, unknown]
      > = [
        [Wallet.getCapabilities(account), { "8453": { atomic: { status: "supported" } } }],
        [Wallet.getAssets({ account }), { "eip155:1": [] }],
        [Eth.getStorageValues({ [account]: [word(0)] }), { nobody: [word(1)] }],
      ];
      for (const [call, answer] of answered) {
        const error = yield* recording(answer).run(Effect.flip(call));
        assert.isTrue(error._tag === "CodecError" && error.on === "result");
      }
      const byChain = yield* recording({ "0x2105": {}, "0x0": {} }).run(
        Wallet.getCapabilities(account),
      );
      assert.deepStrictEqual(byChain, { 0: {}, 8453: {} });
    }),
  );
});

// A provider in the page hands over what it holds: a key set to `undefined`, which JSON would
// drop, is an absent key. What ethect writes never holds one.
describe("a key set to `undefined`", () => {
  it.effect("is absent from an answer, whatever kind of field it is", () =>
    Effect.gen(function* () {
      const receipt = {
        ...(Fixtures.exchanges("eth_getTransactionReceipt")[0]!.response.result as object),
        // read as absent, as `null`, and as an empty list
        contractAddress: undefined,
        blobGasUsed: undefined,
      };
      const read = yield* recording(receipt).run(Eth.getTransactionReceipt(`0x${"ab".repeat(32)}`));
      assert.notProperty(read, "contractAddress");
      assert.notProperty(read, "blobGasUsed");

      const history = { oldestBlock: "0x1", baseFeePerGas: undefined, gasUsedRatio: [0.5] };
      const fees = yield* recording(history).run(Eth.feeHistory(1, "latest", []));
      assert.deepStrictEqual(fees.baseFeePerGas, []);
    }),
  );

  it.effect("is absent from the params a wallet reads", () =>
    Effect.sync(() => {
      // what a wallet double reads from an app in the page
      const read = Schema.decodeUnknownSync(Eth.getBalance.params);
      assert.deepStrictEqual(read([account, undefined]), [account]);
      const request = Schema.decodeUnknownSync(Wallet.sendTransaction.params);
      assert.deepStrictEqual(request([{ from: account, to: account, value: undefined }]), [
        { from: account, to: account },
      ]);
    }),
  );

  it.effect("is never written: an absent key stays absent", () =>
    Effect.gen(function* () {
      const { calls, run } = recording();
      yield* run(Eth.getBalance(account));
      yield* run(Eth.call({ to: account }, "latest"));
      yield* run(Eth.call({ to: account }, undefined, undefined));
      assert.deepStrictEqual(
        calls.map(({ params }) => params),
        [[account], [{ to: account }, "latest"], [{ to: account }]],
      );
    }),
  );
});

describe("what does not fit its schema", () => {
  it.effect("is a chain id of zero, and a block below zero in a JSON number", () =>
    Effect.gen(function* () {
      const answers: ReadonlyArray<
        readonly [Effect.Effect<unknown, Method.Error, Transport.Transport>, unknown]
      > = [
        [Eth.chainId(), "0x0"],
        [Eth.syncing(), { blockNum: -1 }],
      ];
      for (const [call, answer] of answers) {
        const error = yield* recording(answer).run(Effect.flip(call));
        assert.isTrue(error._tag === "CodecError" && error.on === "result");
      }
    }),
  );

  it.effect("is on the failure as it was received, and stays out of the message", () =>
    Effect.gen(function* () {
      // a receipt that is no receipt, and large
      const answer = { logs: Array.from({ length: 1000 }, (_, index) => ({ index })) };
      const error = yield* recording(answer).run(
        Effect.flip(Eth.getTransactionReceipt(`0x${"ab".repeat(32)}`)),
      );
      assert.isTrue(error._tag === "CodecError" && error.on === "result");
      assert.strictEqual(error._tag === "CodecError" && error.value, answer);
      assert.isBelow(error.message.length, 200);
    }),
  );

  it.effect("is on the failure as it was given, for params that cannot be sent", () =>
    Effect.gen(function* () {
      const tooLong: Hex.Hex = `0x${"00".repeat(33)}`;
      const error = yield* refused(Eth.getStorageAt(account, tooLong));
      assert.isTrue(error._tag === "CodecError" && error.on === "params");
      assert.deepStrictEqual(error._tag === "CodecError" && error.value, [account, tooLong]);
    }),
  );
});

describe("a definition with a required param after an optional one", () => {
  const optional = Schema.optionalKey(Quantity.schema);
  // @ts-expect-error a required param cannot follow an optional one
  const method = Method.make()("test_misordered", [optional, Quantity.schema], Schema.Null);
  // @ts-expect-error nor one that may be `undefined`, as the wire schemas write them
  Method.make()("test_misordered", [absent(Quantity.schema), Quantity.schema], Schema.Null);
  // @ts-expect-error nor in a subscription
  const subscription = Subscription.make()("misordered", [optional, Quantity.schema], Schema.Null);

  it.effect("is refused by the types, and fails as a value where they are bypassed", () =>
    Effect.gen(function* () {
      const call = method as unknown as Method.Method<
        string,
        Schema.Tuple<[typeof Quantity.schema]>,
        typeof Schema.Null
      >;
      const error = yield* refused(call(1n));
      assert.isTrue(error._tag === "CodecError" && error.on === "params");
      assert.strictEqual(subscription.kind, "misordered");
    }),
  );
});

describe("the message of params a method refuses", () => {
  const message = (
    call: Effect.Effect<unknown, { readonly message: string }, Transport.Transport>,
  ) => Effect.map(refused(call), (error) => error.message);

  /** A method as code with no types calls it. */
  const untyped = (method: unknown) =>
    method as (
      ...args: ReadonlyArray<unknown>
    ) => Effect.Effect<unknown, { readonly message: string }, Transport.Transport>;

  it.effect("says how many the method takes, and which one is missing, in words", () =>
    Effect.gen(function* () {
      const at = untyped(Eth.getTransactionByBlockNumberAndIndex);
      const prefix = "Invalid params for eth_getTransactionByBlockNumberAndIndex";
      assert.strictEqual(
        yield* message(at(1n)),
        `${prefix}: it takes 2 parameters, the second is missing`,
      );
      assert.strictEqual(
        yield* message(at()),
        `${prefix}: it takes 2 parameters, the first is missing`,
      );
      assert.strictEqual(yield* message(at(1n, 0, 3)), `${prefix}: it takes 2 parameters, not 3`);
      // a flag left out is no param missing, and one too many is still refused
      assert.strictEqual(
        yield* message(untyped(Eth.getBlockByNumber)(1n, undefined, 3)),
        "Invalid params for eth_getBlockByNumber: it takes 2 parameters, not 3",
      );
      const balance = untyped(Eth.getBalance);
      assert.strictEqual(
        yield* message(balance()),
        "Invalid params for eth_getBalance: it takes 1 or 2 parameters, the first is missing",
      );
      const transaction = untyped(Eth.getTransactionByHash);
      assert.strictEqual(
        yield* message(transaction()),
        "Invalid params for eth_getTransactionByHash: it takes 1 parameter, which is missing",
      );
      const number = untyped(Eth.blockNumber);
      assert.strictEqual(
        yield* message(number(1)),
        "Invalid params for eth_blockNumber: it takes no parameters, not 1",
      );
    }),
  );

  it.effect("says which one is wrong, and where in it", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* message(Eth.feeHistory(-1, "latest", [])),
        "Invalid params for eth_feeHistory: Expected a value between 0 and 9007199254740991\n  at the first of 3 parameters",
      );
      assert.strictEqual(
        yield* message(Eth.call({ to: "0x12" as Address.Address }, "latest")),
        'Invalid params for eth_call: Expected an address of 0x and 40 hex digits, in lowercase as Address.make gives it\n  at ["to"] in the first of 4 parameters',
      );
      // with one param, there is no place to say
      assert.strictEqual(
        yield* message(Eth.getTransactionByHash("0x12" as never)),
        "Invalid params for eth_getTransactionByHash: Expected 32 bytes of 0x-prefixed hex",
      );
    }),
  );

  it.effect("leaves the path in the issue of the cause, as Schema gives it", () =>
    Effect.gen(function* () {
      const error = yield* refused(Eth.feeHistory(-1, "latest", []));
      assert(error._tag === "CodecError" && Schema.isSchemaError(error.cause));
      assert(error.cause.issue._tag === "Composite");
      const [first] = error.cause.issue.issues;
      assert(first?._tag === "Pointer");
      assert.deepStrictEqual(first.path, [0]);
    }),
  );
});
