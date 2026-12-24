import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  type Address,
  Erc1155,
  Erc20,
  Erc721,
  type Hex,
  RpcError,
  Transport,
  Tx,
} from "../../../src/index.ts";
import { known } from "../../../src/tx/simulate/preview.ts";
import { alice, bob, made, word } from "./kit.ts";

// What a node answers, written by the test: what no contract on anvil does twice in a row.

const zeros = (bytes: number): Hex.Hex => `0x${"00".repeat(bytes)}`;

/** A log as `eth_simulateV1` sends it. */
const log = (
  address: Address.Address,
  topics: ReadonlyArray<string>,
  data: string = word(1n),
): object => ({
  address,
  topics: topics.map((topic) => (topic.length === 66 ? topic : `0x${topic}`)),
  data: `0x${data}`,
  blockHash: zeros(32),
  blockNumber: "0x1",
  transactionHash: zeros(32),
  transactionIndex: "0x1",
  logIndex: "0x0",
  removed: false,
});

/** A `Transfer` of an ERC-20 to Alice. */
const received = (token: Address.Address) => log(token, [known.Transfer, word(bob), word(alice)]);

/** One read the node was asked for: of ether when it has no target. */
type Read = { readonly to?: Address.Address; readonly data: string };

/** What was asked of the reader: `[to (20) | gas (32) | length (4) | data]*`. */
const readsIn = (asked: string): ReadonlyArray<Read> => {
  const reads: Array<Read> = [];
  for (let at = 2; at < asked.length;) {
    const end = at + 112 + Number.parseInt(asked.slice(at + 104, at + 112), 16) * 2;
    reads.push({
      to: `0x${asked.slice(at, at + 40)}` as Address.Address,
      data: `0x${asked.slice(at + 112, end)}`,
    });
    at = end;
  }
  return reads;
};

/** What a read finds: bytes, or `undefined` when it reverts. */
type Finds = (read: Read, after: boolean) => string | undefined;

/** A node that runs the reader as it is, and says that the calls logged what `logs` gives. */
const node = (options: {
  /** The logs of the one call, for each request. */
  readonly logs: (request: number) => ReadonlyArray<object>;
  readonly finds?: Finds;
  /** What the reader's own call answers instead. */
  readonly reader?: object;
}) => {
  const requests: Array<ReadonlyArray<Read>> = [];
  const block = {
    ...Object.fromEntries(
      ["hash", "parentHash", "sha3Uncles", "stateRoot", "transactionsRoot", "receiptsRoot"].map(
        (name) => [name, zeros(32)],
      ),
    ),
    miner: zeros(20),
    logsBloom: null,
    number: "0x1",
    gasLimit: "0x0",
    gasUsed: "0x0",
    timestamp: "0x0",
    extraData: "0x",
    size: "0x0",
    uncles: [],
    transactions: [],
  };
  const answer = (reads: ReadonlyArray<Read>, after: boolean) => ({
    status: "0x1",
    returnData: `0x${reads
      .map((read) => {
        const found = options.finds?.(read, after) ?? word(after ? 3n : 1n);
        const data = found === "reverts" ? "" : found;
        const size = (data.length / 2).toString(16).padStart(8, "0");
        return `${found === "reverts" ? "00" : "01"}${"00".repeat(8)}${size}${data}`;
      })
      .join("")}`,
    gasUsed: "0x5208",
    logs: [],
    ...options.reader,
  });
  const transport = Transport.Transport.of({
    request: (method, params) => {
      if (method !== "eth_simulateV1") {
        return Effect.fail(RpcError.fromWire({ code: -32601, message: `no method ${method}` }));
      }
      const [{ blockStateCalls }] = params as unknown as [
        { blockStateCalls: ReadonlyArray<{ calls: ReadonlyArray<{ data: string }> }> },
      ];
      const reads = readsIn(blockStateCalls[0]!.calls[0]!.data);
      const logs = options.logs(requests.length);
      requests.push(reads);
      const call = { status: "0x1", returnData: "0x", gasUsed: "0x5208", logs };
      return Effect.succeed([
        { ...block, calls: [answer(reads, false), call, answer(reads, true)] },
      ]);
    },
  });
  return { requests, provide: Effect.provideService(Transport.Transport, transport) };
};

const [first, second] = [made(1), made(2)];
const pay = { to: bob, value: 1n };
/** What the node knows moves, 1 before and 3 after, but not ether, nor the target of the call. */
const still: Finds = ({ to }) => (to === first || to === second ? undefined : word(5n));

describe("Tx.preview: what a node answers", () => {
  it("knows the functions and the events of tokens by what their definitions derive", () => {
    assert.deepStrictEqual(known, {
      balanceOf: Erc20.balanceOf.selector,
      ownerOf: Erc721.ownerOf.selector,
      balanceOfId: Erc1155.balanceOf.selector,
      symbol: Erc20.symbol.selector,
      decimals: Erc20.decimals.selector,
      Transfer: Erc20.Transfer.topic,
      TransferSingle: Erc1155.TransferSingle.topic,
      TransferBatch: Erc1155.TransferBatch.topic,
    });
    assert.strictEqual(Erc721.Transfer.topic, known.Transfer);
  });

  it.effect("asks twice at most: a token that comes up only the second time is unread", () =>
    Effect.gen(function* () {
      const moving = node({
        logs: (request) => [received(request === 0 ? first : second)],
        finds: still,
      });
      const { changes, unread } = yield* moving.provide(Tx.preview(pay, { from: alice }));
      assert.strictEqual(moving.requests.length, 2);
      assert.deepStrictEqual(changes, [
        { _tag: "Token", token: first, before: 1n, after: 3n, diff: 2n },
      ]);
      assert.deepStrictEqual(unread, [second]);
    }),
  );

  it.effect("asks once when the events are of others, or are not those of a token", () =>
    Effect.gen(function* () {
      const quiet = node({
        logs: () => [
          log(first, [known.Transfer, word(bob), word(first)]),
          // an event that names the account, and moves nothing: an approval
          log(first, [`0x${"8c".repeat(32)}`, word(alice), word(bob)]),
          log(first, [word(alice)]),
          log(first, []),
          // the data of a batch that is no batch
          log(first, [known.TransferBatch, word(bob), word(bob), word(alice)], ""),
          log(first, [known.TransferBatch, word(bob), word(bob), word(alice)], "ff".repeat(64)),
          log(first, [known.TransferSingle, word(bob), word(bob), word(alice)], "01"),
        ],
        finds: still,
      });
      const { changes, unread } = yield* quiet.provide(Tx.preview(pay, { from: alice }));
      assert.strictEqual(quiet.requests.length, 1);
      assert.deepStrictEqual([changes, unread], [[], []]);
    }),
  );

  it.effect("reads the parties of an old Transfer, whose event has no topic for them", () =>
    Effect.gen(function* () {
      const old = node({
        logs: () => [log(first, [known.Transfer], word(bob) + word(alice) + word(1n))],
        finds: still,
      });
      const { changes } = yield* old.provide(Tx.preview(pay, { from: alice }));
      assert.deepStrictEqual(
        changes.map((change) => change._tag === "Token" && change.token),
        [first],
      );
    }),
  );

  it.effect("a symbol that is no text and decimals that are none are not said", () =>
    Effect.gen(function* () {
      const nameOf = (symbol: string, decimals: string) =>
        node({
          logs: () => [],
          finds: (read, after) =>
            read.data === known.symbol
              ? symbol
              : read.data === known.decimals
                ? decimals
                : still(read, after),
        })
          .provide(Tx.preview(pay, { from: alice, tokens: [first], metadata: true }))
          .pipe(
            Effect.map(({ changes }) =>
              changes.map((change) => change._tag === "Token" && [change.symbol, change.decimals]),
            ),
          );
      const text = word(32n) + word(3n) + "555344".padEnd(64, "0");
      assert.deepStrictEqual(yield* nameOf(text, word(6n)), [["USD", 6]]);
      assert.deepStrictEqual(yield* nameOf("ff".repeat(40), word(256n)), [[undefined, undefined]]);
      assert.deepStrictEqual(yield* nameOf("reverts", "reverts"), [[undefined, undefined]]);
      assert.deepStrictEqual(yield* nameOf("55".repeat(32), ""), [["U".repeat(32), undefined]]);
    }),
  );

  it.effect("fails in words when the balances are not read, and says nothing half right", () =>
    Effect.gen(function* () {
      const said = (reader: object) =>
        node({ logs: () => [], reader })
          .provide(Effect.flip(Tx.preview(pay, { from: alice })))
          .pipe(
            Effect.map((error) => {
              assert(error._tag === "TxUnsupported");
              assert.strictEqual(error.reason, "simulation");
              return error.message;
            }),
          );
      const end = "`Tx.simulate` can run them on such a node, and says nothing of the balances";
      // the state override is ignored: no code answers at that address
      assert.strictEqual(
        yield* said({ returnData: "0x" }),
        `The calls cannot be previewed: the node did not run the code that reads the balances. ${end}`,
      );
      assert.strictEqual(
        yield* said({
          status: "0x0",
          returnData: "0x",
          error: { code: -32000, message: "out of gas" },
        }),
        `The calls cannot be previewed: the balances could not be read (out of gas). ${end}`,
      );
    }),
  );
});
