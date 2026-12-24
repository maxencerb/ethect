/**
 * What is said of a transaction that reverted, for each thing a node answers when it is run again
 * before its block and after it. The node is scripted: `replay.anvil.test.ts` runs a real one.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import {
  Address,
  Chain,
  Err,
  type Hash,
  Revert,
  RpcError,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { asUnknown } from "../../src/contract/internal/error.ts";
import { register } from "../../src/internal/chain.ts";
import { Closed, Taken } from "../contract/definitions.ts";
import { marker } from "../harness/leaks.ts";

const hash = `0x${"aa".repeat(32)}` as Hash.Hash;
const from = `0x${"a1".repeat(20)}` as Address.Address;
const to = `0x${"b0".repeat(20)}` as Address.Address;
const block = `0x${"0b".repeat(32)}`;
const errors = [Closed, Taken] as const;

/** What a transaction carries on this node, and what a run of it asks for. */
const sent = {
  hash,
  type: "0x2",
  chainId: "0x1",
  from,
  to,
  nonce: "0x0",
  gas: "0x7530",
  maxFeePerGas: "0x9",
  maxPriorityFeePerGas: "0x1",
  value: "0x1",
  input: "0x1234",
  accessList: [],
  blockHash: block,
  blockNumber: "0xa",
  transactionIndex: "0x1",
  r: "0x1",
  s: "0x1",
  yParity: "0x0",
};
const asked = {
  from: Address.checksum(from),
  to: Address.checksum(to),
  data: "0x1234",
  value: "0x1",
  gas: "0x7530",
};

const receipt = {
  transactionHash: hash,
  transactionIndex: "0x1",
  blockHash: block,
  blockNumber: "0xa",
  from,
  to,
  cumulativeGasUsed: "0x5208",
  gasUsed: "0x5208",
  effectiveGasPrice: "0x7",
  logs: [],
  logsBloom: "0x",
  status: "0x0",
  type: "0x2",
};

const header = {
  hash: block,
  parentHash: block,
  sha3Uncles: block,
  miner: from,
  stateRoot: block,
  transactionsRoot: block,
  receiptsRoot: block,
  logsBloom: null,
  number: "0xa",
  gasLimit: "0x1",
  gasUsed: "0x0",
  timestamp: "0x64",
  extraData: "0x",
  size: "0x0",
  uncles: [],
  transactions: [],
};

type Answer = Effect.Effect<unknown, Transport.Error>;

const says = (code: number, message: string, data?: string): Answer =>
  Effect.fail(RpcError.fromWire({ code, message, ...(data !== undefined && { data }) }));

const passes: Answer = Effect.succeed("0x");
const reverts = (data: string) => says(3, "execution reverted", data);
const closed = asUnknown(new Closed({ number: 10n, time: 100n })).data;
const taken = asUnknown(new Taken({})).data;
const outOfGas = says(-32000, "out of gas");
const noState = says(-32000, "missing trie node 01 (path ) <nil>");
const busy: Answer = Effect.fail(
  new TransportError.TransportError({
    reason: { _tag: "HttpStatus", status: 429, body: "" },
    message: "<redacted> answered with HTTP status 429",
    cause: new Error(`POST https://node.test/${marker}`),
  }),
);

interface Node {
  /** What a run says, by the params of its `eth_call`. */
  readonly runs: (params: ReadonlyArray<any>) => Answer;
  readonly transaction?: object | null;
  /** What it answers when it is asked for the transaction, in place of one. */
  readonly silent?: Answer;
  readonly receipt?: object;
  readonly block?: Answer;
  readonly chain?: Chain.Any;
}

/** A run is before its block or after it: by the block it is asked at. */
const at = (before: Answer, after: Answer): Node => ({
  runs: ([, number]) => (number === "0x9" ? before : after),
});

const node = ({ runs, transaction, receipt: over, block: answer, chain, silent }: Node) => {
  const calls: Array<ReadonlyArray<unknown>> = [];
  const request = (method: string, params: ReadonlyArray<unknown>): Answer => {
    switch (method) {
      case "eth_getTransactionReceipt":
        return Effect.succeed({ ...receipt, ...over });
      case "eth_getTransactionByHash":
        if (silent !== undefined) return silent;
        return Effect.succeed(transaction === null ? null : { ...sent, ...transaction });
      case "eth_getBlockByHash":
        return answer ?? Effect.succeed(header);
      case "eth_call":
        return Effect.suspend(() => (calls.push(params), runs(params)));
      case "eth_chainId":
        return Effect.succeed("0x8f");
      default:
        return Effect.die(new Error(method));
    }
  };
  const service = Transport.Transport.of({
    request: (method, params) => request(method, params as never),
  });
  // as `Transport.layer` does of the chain it is given
  if (chain !== undefined) register(service, chain);
  return { calls, layer: Layer.succeed(Transport.Transport)(service) };
};

const failureOf = (scripted: Node) => {
  const { calls, layer } = node(scripted);
  return Tx.receipt(hash, { errors }).pipe(
    Effect.flip,
    Effect.provide(layer),
    Effect.map((error) => {
      assert.instanceOf(error, Tx.Reverted);
      return { error, reason: error.reason, calls };
    }),
  );
};

/** The `Tx.Unexplained` a failure holds. */
const unsure = (scripted: Node) =>
  Effect.map(failureOf(scripted), ({ error, reason, calls }) => {
    assert.instanceOf(reason, Tx.Unexplained);
    return { error, reason, calls };
  });

const none = new Revert.Unknown({ selector: "0x", data: "0x" });

describe("a transaction that reverted, run again before its block and after it", () => {
  it.effect("reverts alike: that is the reason", () =>
    Effect.gen(function* () {
      const { error, calls } = yield* failureOf(at(reverts(closed), reverts(closed)));
      assert.deepStrictEqual(error.reason, new Closed({ number: 10n, time: 100n }));
      assert.isUndefined(error.cause);
      // the run before is in a block of its number and its time, the one after is at its price
      assert.deepStrictEqual(
        calls.toSorted((a, b) => b.length - a.length),
        [
          [asked, "0x9", {}, { number: "0xa", time: "0x64" }],
          [{ ...asked, gasPrice: "0x7" }, "0xa"],
        ],
      );
    }),
  );

  it.effect("reverts with no data, which a node may leave out: a revert with none", () =>
    Effect.gen(function* () {
      const bare = says(-32000, "execution reverted");
      for (const after of [bare, reverts("0x")]) {
        const { reason } = yield* failureOf(at(bare, after));
        assert.instanceOf(reason, Revert.Unknown);
        assert.strictEqual(reason.data, "0x");
      }
    }),
  );

  it.effect("reverts otherwise: the one after its block is likely", () =>
    Effect.gen(function* () {
      const { error, reason } = yield* unsure(at(reverts(taken), reverts(closed)));
      assert.strictEqual(reason.replay, "inconclusive");
      assert.instanceOf(reason.likely, Closed);
      assert.strictEqual(
        error.message,
        "A call reverted: Most likely: Closed(number: 10, time: 100). Run again before its block and after it, it did not do the same, so this is not sure",
      );
    }),
  );

  it.effect("passes one of the two times: what the other one says is likely", () =>
    Effect.gen(function* () {
      const after = yield* unsure(at(passes, reverts(taken)));
      assert.strictEqual(after.reason.replay, "inconclusive");
      assert.instanceOf(after.reason.likely, Taken);
      const before = yield* unsure(at(reverts(taken), passes));
      assert.strictEqual(before.reason.replay, "inconclusive");
      assert.instanceOf(before.reason.likely, Taken);
    }),
  );

  it.effect("the same error with other fields is not alike", () =>
    Effect.gen(function* () {
      const other = asUnknown(new Closed({ number: 9n, time: 99n })).data;
      const { reason } = yield* unsure(at(reverts(other), reverts(closed)));
      assert.deepStrictEqual(reason.likely, new Closed({ number: 10n, time: 100n }));
    }),
  );

  it.effect("could not be run one of the two times: unanswered, and the other one is likely", () =>
    Effect.gen(function* () {
      const after = yield* unsure(at(noState, reverts(taken)));
      assert.strictEqual(after.reason.replay, "unanswered");
      assert.instanceOf(after.reason.likely, Taken);
      assert.instanceOf(after.error.cause, RpcError.RpcError);
      assert.strictEqual(
        after.error.message,
        "A call reverted: Most likely: Taken(). The node could not run it again both before its block and after it, so this is not sure. Ask a node that has the state of older blocks (the node said: missing trie node 01 (path ) <nil>)",
      );
      const before = yield* unsure(at(reverts(taken), noState));
      assert.strictEqual(before.reason.replay, "unanswered");
      assert.instanceOf(before.reason.likely, Taken);
      // the one that ran passed: nothing is likely
      const nothing = yield* unsure(at(passes, noState));
      assert.strictEqual(nothing.reason.replay, "unanswered");
      assert.isFalse("likely" in nothing.reason);
    }),
  );
});

describe("a transaction that passes both times it is run again", () => {
  const twice = at(passes, passes);
  const message = (scripted: Partial<Node>) =>
    Effect.map(unsure({ ...twice, ...scripted }), ({ reason }) => {
      assert.strictEqual(reason.replay, "inconclusive");
      assert.isFalse("likely" in reason);
      return reason.message;
    });
  const start = "It does not revert when it is run again. ";
  const end = "Simulate it before you send it again";
  const block = "A transaction before it in the block may have changed the outcome. ";
  const gas = "It used all its gas: give it more. ";

  it.effect("the block is blamed, unless it was the first of it", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* message({}), start + block + end);
      const first = { transactionIndex: "0x0" };
      assert.strictEqual(yield* message({ receipt: first }), start + end);
    }),
  );

  it.effect("one that used all its gas is told so, and not on a chain that charges the limit", () =>
    Effect.gen(function* () {
      const all = { gasUsed: sent.gas };
      assert.strictEqual(yield* message({ receipt: all }), start + gas + end);
      // Monad, known by what the transaction says, then by the transport
      const monad = { receipt: all, transaction: { chainId: "0x8f" } };
      assert.strictEqual(yield* message(monad), start + block + end);
      const chain = Chain.make({
        id: 143,
        name: "Monad",
        nativeCurrency: { name: "MON", symbol: "MON", decimals: 18 },
        rpc: { http: [] },
      });
      const said = {
        receipt: all,
        transaction: { type: "0x0", gasPrice: "0x7", chainId: undefined },
        chain,
      };
      assert.strictEqual(yield* message(said), start + block + end);
    }),
  );
});

describe("a run that fails and does not revert", () => {
  // the words of the clients, read on public nodes: Geth's, which Nethermind, Bor, Nitro, Scroll
  // and Avalanche say too, then those of reth and anvil
  const words = [
    "out of gas",
    "invalid opcode: INVALID",
    "invalid opcode: opcode 0xc not defined",
    "invalid jump destination",
    "stack underflow (0 <=> 1)",
    "stack limit reached 1024 (1023)",
    "return data out of bounds",
    "max code size exceeded: code size 131073 limit 24576",
    "out of gas: gas required exceeds: 100000",
    "EVM error: InvalidFEOpcode",
    "EVM error: OutOfOffset",
  ];

  it.effect("both times: it has no data, and the node says what happened", () =>
    Effect.gen(function* () {
      for (const said of words) {
        const halts = says(-32000, said);
        const { error } = yield* failureOf(at(halts, halts));
        assert.deepStrictEqual(error.reason, none, said);
        assert.strictEqual(
          error.message,
          `A call reverted: Reverted without data (the node said: ${said})`,
        );
      }
    }),
  );

  it.effect("one of the two times: it is likely, with what the node said", () =>
    Effect.gen(function* () {
      const { error, reason } = yield* unsure(at(passes, outOfGas));
      assert.strictEqual(reason.replay, "inconclusive");
      assert.deepStrictEqual(reason.likely, none);
      assert.match(error.message, /\(the node said: out of gas\)$/);
    }),
  );
});

describe("what a node that cannot run it says", () => {
  // read on the same nodes, asked for a block they no longer have
  const words = [
    "historical state 90c2 is not available",
    "missing trie node 0000 (path ) <nil>",
    "No state available for block 100 (0xfb1c)",
    "no state found for block 100 or any of its 8192 ancestors",
    "Archive requests require a personal token",
    "state at block #100 is pruned",
  ];

  it.effect("a state it no longer has: ask another node, whatever gas was used", () =>
    Effect.gen(function* () {
      for (const said of words) {
        const lost = says(-32000, said);
        const all = { gasUsed: sent.gas };
        const { error, reason } = yield* unsure({ ...at(lost, lost), receipt: all });
        assert.strictEqual(reason.replay, "unanswered");
        assert.strictEqual(
          error.message,
          `A call reverted: The node could not run it again both before its block and after it, so the reason is not known. Ask a node that has the state of older blocks (the node said: ${said})`,
        );
      }
    }),
  );

  it.effect("no answer at all is the cause, with no advice, and its URL is not written", () =>
    Effect.gen(function* () {
      const { error, reason } = yield* unsure(at(busy, busy));
      assert.strictEqual(reason.replay, "unanswered");
      assert.instanceOf(error.cause, TransportError.TransportError);
      assert.strictEqual(
        error.message,
        "A call reverted: The node could not run it again both before its block and after it, so the reason is not known (no answer: <redacted> answered with HTTP status 429)",
      );
      // written as JSON, it is read back as its class, without what the HTTP client said
      const Json = Schema.fromJsonString(Schema.toCodecJson(Err.schema(Tx.Reverted)));
      const json = yield* Schema.encodeEffect(Json)(error);
      for (const said of [error.message, String(error), json]) assert.notInclude(said, marker);
      const back = yield* Schema.decodeEffect(Json)(json);
      assert.instanceOf(back.cause, TransportError.TransportError);
      assert.strictEqual(back.message, error.message);
    }),
  );

  it.effect("the transaction itself: no run, and the cause when there is one", () =>
    Effect.gen(function* () {
      const gone = yield* unsure({ ...at(passes, passes), transaction: null });
      assert.strictEqual(gone.reason.replay, "unanswered");
      assert.isUndefined(gone.error.cause);
      assert.deepStrictEqual(gone.calls, []);
      const unheard = yield* unsure({ ...at(passes, passes), silent: busy });
      assert.strictEqual(unheard.reason.replay, "unanswered");
      assert.instanceOf(unheard.error.cause, TransportError.TransportError);
    }),
  );

  it.effect("nothing, for ten seconds: the revert is said", () =>
    Effect.gen(function* () {
      const waiting = yield* Effect.forkChild(unsure(at(reverts(taken), Effect.never)));
      yield* TestClock.adjust("9 seconds");
      assert.isUndefined(waiting.pollUnsafe());
      yield* TestClock.adjust("1 second");
      const { error, reason } = yield* Fiber.join(waiting);
      assert.strictEqual(reason.replay, "unanswered");
      assert.isUndefined(error.cause);
      assert.lengthOf(error.receipts, 1);
    }),
  );
});

describe("what a run is asked again for", () => {
  const before = ([, number]: ReadonlyArray<unknown>) => number === "0x9";

  it.effect("the fields of a block a node does not take: before its block, without them", () =>
    Effect.gen(function* () {
      const refuses = says(-32602, "too many arguments, want at most 3");
      const { error, calls } = yield* failureOf({
        runs: (params) => (params.length > 3 ? refuses : reverts(taken)),
      });
      assert.instanceOf(error.reason, Taken);
      assert.lengthOf(calls, 3);
      assert.deepStrictEqual(calls.filter(before).at(-1), [asked, "0x9"]);
    }),
  );

  it.effect("a block that cannot be read: before its block, without its fields", () =>
    Effect.gen(function* () {
      for (const block of [Effect.succeed(null), busy]) {
        const { error, calls } = yield* failureOf({ ...at(reverts(taken), reverts(taken)), block });
        assert.instanceOf(error.reason, Taken);
        assert.lengthOf(calls, 2);
        assert.deepStrictEqual(calls.find(before), [asked, "0x9"]);
      }
    }),
  );

  it.effect("a price its sender can no longer pay: after its block, at no price", () =>
    Effect.gen(function* () {
      const poor = says(-32000, "err: insufficient funds for gas * price + value: address 0x");
      const { error, calls } = yield* failureOf({
        runs: ([request]) => ("gasPrice" in request ? poor : reverts(taken)),
      });
      assert.instanceOf(error.reason, Taken);
      assert.lengthOf(calls, 3);
      assert.deepInclude(calls, [asked, "0xa"]);
    }),
  );
});

describe("what a run carries", () => {
  it.effect("a price of 0 when it paid none, and no price when the receipt says none", () =>
    Effect.gen(function* () {
      for (const [effectiveGasPrice, price] of [
        ["0x0", { gasPrice: "0x0" }],
        [undefined, {}],
      ] as const) {
        const { calls } = yield* failureOf({
          ...at(reverts(taken), reverts(taken)),
          receipt: { effectiveGasPrice },
        });
        assert.deepInclude(calls, [{ ...asked, ...price }, "0xa"]);
      }
    }),
  );

  it.effect("its access list, its authorizations and the hashes of its blobs, both times", () =>
    Effect.gen(function* () {
      const accessList = [{ address: to, storageKeys: [block] }];
      const authorization = { address: to, chainId: "0x1", nonce: "0x0", yParity: "0x0" };
      const signature = { r: "0x1", s: "0x1" };
      const blobs = { maxFeePerBlobGas: "0x1", blobVersionedHashes: [block] };
      for (const [transaction, lists] of [
        [
          { type: "0x1", gasPrice: "0x7", accessList },
          { accessList: [{ ...accessList[0], address: asked.to }] },
        ],
        [
          { type: "0x4", authorizationList: [{ ...authorization, ...signature }] },
          { authorizationList: [{ ...authorization, ...signature, address: asked.to }] },
        ],
        [{ type: "0x3", ...blobs }, { blobVersionedHashes: [block] }],
      ] as const) {
        const { calls } = yield* failureOf({
          ...at(reverts(taken), reverts(taken)),
          transaction,
        });
        assert.lengthOf(calls, 2);
        for (const [request] of calls) {
          const { gasPrice: _, ...rest } = request as { readonly gasPrice?: string };
          assert.deepStrictEqual(rest, { ...asked, ...lists });
        }
      }
    }),
  );

  it.effect("no target, for a contract that was being created", () =>
    Effect.gen(function* () {
      const { calls } = yield* failureOf({
        ...at(reverts(taken), reverts(taken)),
        transaction: { to: null },
      });
      for (const [request] of calls) assert.notProperty(request, "to");
    }),
  );
});
