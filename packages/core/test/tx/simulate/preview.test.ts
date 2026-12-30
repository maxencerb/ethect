import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  Abi,
  type Address,
  Erc1155,
  Erc20,
  Erc721,
  Ev,
  type Hex,
  RpcError,
  Transport,
  Tx,
} from "../../../src/index.ts";
import { known } from "../../../src/tx/simulate/assets.ts";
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

/**
 * What a read finds: bytes, `"reverts"`, `"burns"` when it reverts having used most of its gas, or
 * nothing: 1 before the calls and 3 after.
 */
type Finds = (read: Read, after: boolean) => string | undefined;

/** Who asks the reader, as a read of its ether names it. */
const asker = `0x${word(0x7265616465720000000000000000000000000002n)}`;

/** A node that runs the reader as it is, and says that the calls logged what `logs` gives. */
const node = (options: {
  /** The logs of the one call, for each request. */
  readonly logs: (request: number) => ReadonlyArray<object>;
  readonly finds?: Finds;
  /** What the reader's own call answers instead. */
  readonly reader?: object;
  /** What the one call answers instead. */
  readonly call?: object;
  /** What the node fails with. */
  readonly fails?: { readonly code: number; readonly message: string };
  /** What the node gives back to whoever sends a call, of fees that it did not take. */
  readonly credits?: bigint;
}) => {
  const requests: Array<ReadonlyArray<Read>> = [];
  /** Whether each request asked for the transfers of ether. */
  const traced: Array<boolean> = [];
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
        const found =
          read.data === asker
            ? word(7n + (after ? (options.credits ?? 0n) : 0n)) // somebody sent it some, once
            : (options.finds?.(read, after) ?? word(after ? 3n : 1n));
        const failed = found === "reverts" || found === "burns";
        const data = failed ? "" : found;
        const gas = (found === "burns" ? 900_000 : 3_000).toString(16).padStart(16, "0");
        const size = (data.length / 2).toString(16).padStart(8, "0");
        return `${failed ? "00" : "01"}${gas}${size}${data}`;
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
      if (options.fails) return Effect.fail(RpcError.fromWire(options.fails));
      const [{ blockStateCalls, traceTransfers = false }] = params as unknown as [
        {
          readonly blockStateCalls: ReadonlyArray<{ calls: ReadonlyArray<{ data: string }> }>;
          readonly traceTransfers?: boolean;
        },
      ];
      traced.push(traceTransfers);
      const reads = readsIn(blockStateCalls[0]!.calls[0]!.data);
      const logs = options.logs(requests.length);
      requests.push(reads);
      const call = { status: "0x1", returnData: "0x", gasUsed: "0x5208", logs, ...options.call };
      return Effect.succeed([
        { ...block, calls: [answer(reads, false), call, answer(reads, true)] },
      ]);
    },
  });
  return { requests, traced, provide: Effect.provideService(Transport.Transport, transport) };
};

const [first, second] = [made(1), made(2)];
const pay = { to: bob, value: 1n };
/** What the node knows moves, 1 before and 3 after, but not ether, nor the target of the call. */
const still: Finds = ({ to }) => (to === first || to === second ? undefined : word(5n));

const erc777 = Abi.parse([
  "function isOperatorFor(address operator, address tokenHolder) view returns (bool)",
  "event AuthorizedOperator(address indexed operator, address indexed holder)",
]);
const erc6909 = Abi.parse([
  "function isOperator(address owner, address spender) view returns (bool)",
  "event OperatorSet(address indexed owner, address indexed spender, bool approved)",
  "event Transfer(address caller, address indexed sender, address indexed receiver, uint256 indexed id, uint256 amount)",
]);
const weth = Abi.parse([
  "event Deposit(address indexed dst, uint256 wad)",
  "event Withdrawal(address indexed src, uint256 wad)",
]);

describe("Tx.preview: what a node answers", () => {
  it("knows the functions and the events of tokens by what their definitions derive", () => {
    assert.deepStrictEqual(known, {
      balanceOf: Erc20.balanceOf.selector,
      ownerOf: Erc721.ownerOf.selector,
      balanceOfId: Erc1155.balanceOf.selector,
      allowance: Erc20.allowance.selector,
      getApproved: Erc721.getApproved.selector,
      isApprovedForAll: Erc721.isApprovedForAll.selector,
      isOperatorFor: erc777.isOperatorFor.selector,
      isOperator: erc6909.isOperator.selector,
      approve: Erc20.approve.selector,
      symbol: Erc20.symbol.selector,
      decimals: Erc20.decimals.selector,
      Transfer: Erc20.Transfer.topic,
      TransferSingle: Erc1155.TransferSingle.topic,
      TransferBatch: Erc1155.TransferBatch.topic,
      TransferOfId: erc6909.Transfer.topic,
      Deposit: weth.Deposit.topic,
      Withdrawal: weth.Withdrawal.topic,
      Approval: Erc20.Approval.topic,
      ApprovalForAll: Erc721.ApprovalForAll.topic,
      AuthorizedOperator: erc777.AuthorizedOperator.topic,
      OperatorSet: erc6909.OperatorSet.topic,
    });
    assert.strictEqual(Erc721.Transfer.topic, known.Transfer);
    assert.strictEqual(Erc721.Approval.topic, known.Approval);
    assert.strictEqual(Erc1155.ApprovalForAll.topic, known.ApprovalForAll);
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
      assert.deepStrictEqual(unread, [{ token: second }]);
    }),
  );

  it.effect("a node that gives back fees it did not take: ether is what its transfers say", () =>
    Effect.gen(function* () {
      const traced = `0x${"e".repeat(40)}` as Address.Address;
      const ether = (from: Address.Address, to: Address.Address, amount: bigint) =>
        log(traced, [known.Transfer, word(from), word(to)], word(amount));
      const mantle = node({
        credits: 10n ** 17n,
        finds: ({ to }) => (to === bob ? word(5n) : undefined),
        // the balance of Alice goes from 1 to 3, and she gave more than she got
        logs: (request) => [
          received(first),
          ...(request === 0 ? [] : [ether(alice, bob, 5n), ether(bob, alice, 4n)]),
        ],
      });
      const { changes, unread } = yield* mantle.provide(Tx.preview(pay, { from: alice }));
      assert.deepStrictEqual(mantle.traced, [false, true]);
      assert.deepStrictEqual(changes, [
        { _tag: "Ether", before: 1n, after: 0n, diff: -1n },
        { _tag: "Token", token: first, before: 1n, after: 3n, diff: 2n },
      ]);
      assert.deepStrictEqual(unread, []);

      // the account of somebody else, and one that nothing reached
      for (const [account, diff] of [
        [bob, 1n],
        [made(9), 0n],
      ] as const) {
        const other = yield* mantle.provide(Tx.preview(pay, { from: alice, account }));
        const [found] = other.changes.filter(({ _tag }) => _tag === "Ether");
        assert.strictEqual(found?.diff ?? 0n, diff);
      }
    }),
  );

  it.effect("ether is counted once where the chain writes its logs and the node does too", () =>
    Effect.gen(function* () {
      const traced = `0x${"e".repeat(40)}` as Address.Address;
      const pays = (written: Address.Address) =>
        log(written, [known.Transfer, word(alice), word(bob)], word(1n));
      // geth and reth give the first, anvil gives the two
      for (const written of [[Ev.ether], [traced, Ev.ether]]) {
        const forked = node({ credits: 1n, finds: () => word(5n), logs: () => written.map(pays) });
        const { changes } = yield* forked.provide(Tx.preview(pay, { from: alice }));
        assert.deepStrictEqual(forked.traced, [false, true]);
        assert.deepStrictEqual(changes, [{ _tag: "Ether", before: 5n, after: 4n, diff: -1n }]);
      }
    }),
  );

  it.effect("an event that names the account and cannot be read whole is said", () =>
    Effect.gen(function* () {
      const [single, batch] = [known.TransferSingle, known.TransferBatch];
      const parties = [word(bob), word(bob), word(alice)];
      for (const [topic, data] of [
        [batch, ""],
        [batch, "ff".repeat(64)],
        // two ids are said, and one is there
        [batch, word(64n) + word(0n) + word(2n) + word(5n)],
        [single, "01"],
      ] as const) {
        const broken = node({ logs: () => [log(first, [topic, ...parties], data)], finds: still });
        const { changes, unread } = yield* broken.provide(Tx.preview(pay, { from: alice }));
        assert.deepStrictEqual([changes, unread], [[], [{ token: first }]]);
      }
      // none is moved by a batch of none
      const empty = word(64n) + word(96n) + word(0n) + word(0n);
      const none = node({ logs: () => [log(first, [batch, ...parties], empty)], finds: still });
      const { unread } = yield* none.provide(Tx.preview(pay, { from: alice }));
      assert.deepStrictEqual([unread, none.requests.length], [[], 1]);
    }),
  );

  it.effect("the ids of an ERC-6909", () =>
    Effect.gen(function* () {
      const topics = [known.TransferOfId, word(bob), word(alice), word(9n)];
      const { changes, unread } = yield* node({
        logs: () => [log(first, topics, word(bob) + word(2n))],
        finds: still,
      }).provide(Tx.preview(pay, { from: alice }));
      const id = { _tag: "Nft", token: first, id: 9n, before: 1n, after: 3n, diff: 2n } as const;
      assert.deepStrictEqual(changes, [id]);
      assert.deepStrictEqual(unread, []);
      // a contract that counts them for `balanceOf(account)`: the count is no token
      const counting = yield* node({
        logs: () => [log(first, topics, word(bob) + word(2n))],
        finds: still,
      }).provide(Tx.preview({ to: first, data: "0x" }, { from: alice }));
      assert.deepStrictEqual(counting.changes, [id]);
    }),
  );

  it.effect("a contract that is no token is not said, unless it was named as one", () =>
    Effect.gen(function* () {
      const finds: Finds = ({ to }) => (to === first ? "reverts" : word(5n));
      // a `Deposit` that names the account, of what has no balance
      const logs = () => [log(first, [known.Deposit, word(alice)])];
      const call = { to: first, data: "0x" } as const;
      const vault = yield* node({ logs, finds }).provide(Tx.preview(call, { from: alice }));
      assert.deepStrictEqual(vault.unread, []);
      const named = yield* node({ logs, finds }).provide(
        Tx.preview(call, { from: alice, tokens: [first] }),
      );
      assert.deepStrictEqual(named.unread, [{ token: first }]);
    }),
  );

  it.effect("ether taken out of its token, whose event has a name of its own", () =>
    Effect.gen(function* () {
      const { changes } = yield* node({
        logs: () => [log(first, [known.Withdrawal, word(alice)])],
        finds: still,
      }).provide(Tx.preview(pay, { from: alice }));
      assert.deepStrictEqual(changes, [
        { _tag: "Token", token: first, before: 1n, after: 3n, diff: 2n },
      ]);
    }),
  );

  it.effect("a token that is read on one side only is said, its event or not", () =>
    Effect.gen(function* () {
      for (const [logs, failing] of [
        [[], true],
        [[], false],
        [[received(bob)], true],
        [[log(bob, [known.Deposit, word(alice)])], true],
      ] as const) {
        const { changes, unread } = yield* node({
          logs: () => logs,
          finds: ({ to }, after) => (to === bob && after === failing ? "reverts" : word(5n)),
        }).provide(Tx.preview(pay, { from: alice }));
        assert.deepStrictEqual([changes, unread], [[], [{ token: bob }]]);
      }
    }),
  );

  it.effect(
    "an id has no owner when its read reverts, and is not known when it ran out of gas",
    () =>
      Effect.gen(function* () {
        const id = [known.Transfer, word(bob), word(alice), word(7n)];
        const owned = (before: string) =>
          node({
            logs: () => [log(first, id, "")],
            finds: ({ to, data }, after) =>
              to !== first
                ? word(5n)
                : data.startsWith(known.ownerOf)
                  ? after
                    ? word(alice)
                    : before
                  : word(after ? 1n : 0n),
          }).provide(Tx.preview(pay, { from: alice }));
        const change = {
          _tag: "Nft",
          token: first,
          id: 7n,
          before: 0n,
          after: 1n,
          diff: 1n,
        } as const;
        const got = yield* owned("reverts");
        assert.deepStrictEqual([got.changes, got.unread], [[change], []]);
        const unknown = yield* owned("burns");
        assert.deepStrictEqual(unknown.unread, [{ token: first, id: 7n }]);
        // the count of the contract, which the id does not explain any more
        assert.deepStrictEqual(unknown.changes, [
          { _tag: "Token", token: first, before: 0n, after: 1n, diff: 1n },
        ]);
      }),
  );

  it.effect("a token whose event has its amount for a topic is read as a token", () =>
    Effect.gen(function* () {
      const topics = [known.Transfer, word(bob), word(alice), word(2n)];
      const { changes, unread } = yield* node({
        logs: () => [log(first, topics, "")],
        finds: (read, after) =>
          read.data.startsWith(known.ownerOf) ? "reverts" : still(read, after),
      }).provide(Tx.preview(pay, { from: alice }));
      assert.deepStrictEqual(changes, [
        { _tag: "Token", token: first, before: 1n, after: 3n, diff: 2n },
      ]);
      assert.deepStrictEqual(unread, []);
    }),
  );

  it.effect("an approval nobody can read is said, with whom it is for", () =>
    Effect.gen(function* () {
      // ether, whose read is an address alone, and tokens
      const held = (data: string) => data.length === 66 || data.startsWith(known.balanceOf);
      const allReverts: Finds = ({ data }) => (data.length === 66 ? word(5n) : "reverts");
      const approving = (topics: ReadonlyArray<string>) =>
        node({
          logs: () => [log(first, topics, topics.length === 4 ? "" : word(1n))],
          finds: ({ data }) => (held(data) ? word(5n) : "reverts"),
        }).provide(Tx.preview(pay, { from: alice }));
      const token = yield* approving([known.Approval, word(alice), word(bob)]);
      assert.deepStrictEqual(token.unread, [{ token: first, spender: bob }]);
      const nft = yield* approving([known.Approval, word(alice), word(bob), word(7n)]);
      assert.deepStrictEqual(nft.unread, [{ token: first, id: 7n, spender: bob }]);
      const nfts = yield* approving([known.ApprovalForAll, word(alice), word(bob)]);
      assert.deepStrictEqual(nfts.unread, [{ token: first, spender: bob }]);
      assert.deepStrictEqual([...token.approvals, ...nft.approvals, ...nfts.approvals], []);
      // an `approve` that logs nothing, of a contract that is no token
      const { unread } = yield* node({
        logs: () => [],
        finds: allReverts,
        call: { returnData: `0x${word(1n)}` },
      }).provide(Tx.preview(Erc20(second).approve(bob, 1n), { from: alice }));
      assert.deepStrictEqual(unread, []);
      // and of one that has balances, which says nothing of what it allows
      const quiet = yield* node({
        logs: () => [],
        finds: ({ data }) => (held(data) ? word(5n) : "reverts"),
        call: { returnData: `0x${word(1n)}` },
      }).provide(Tx.preview(Erc20(second).approve(bob, 1n), { from: alice }));
      assert.deepStrictEqual(quiet.unread, [{ token: second, spender: bob }]);
    }),
  );

  it.effect("an approval of an id that only its event tells of, as a permit gives one", () =>
    Effect.gen(function* () {
      // what may be taken before the calls and after them, and who had the id before
      const permitted = (topics: ReadonlyArray<string>, before: string, owner: string) =>
        node({
          logs: () => [log(first, topics, topics.length === 4 ? "" : word(7n))],
          finds: ({ to, data }, after) =>
            to !== first
              ? word(5n)
              : data.startsWith(known.getApproved)
                ? after
                  ? word(bob)
                  : before
                : data.startsWith(known.ownerOf)
                  ? after
                    ? word(alice)
                    : owner
                  : word(0n),
        }).provide(Tx.preview(pay, { from: alice }));
      const right = { _tag: "Nft", token: first, spender: bob, id: 7n } as const;
      const nft = [known.Approval, word(alice), word(bob), word(7n)];
      // it was there already, and it was there of another owner
      assert.deepStrictEqual((yield* permitted(nft, word(bob), word(alice))).approvals, []);
      assert.deepStrictEqual((yield* permitted(nft, word(bob), word(second))).approvals, [right]);
      // an ERC-404 has the id where an ERC-20 has the amount
      const hybrid = [known.Approval, word(alice), word(bob)];
      assert.deepStrictEqual((yield* permitted(hybrid, word(0n), word(alice))).approvals, [right]);
    }),
  );

  it.effect("an `approve` written with capitals, and one for the account itself", () =>
    Effect.gen(function* () {
      const approving = (spender: Address.Address) =>
        node({
          logs: () => [],
          finds: ({ to, data }, after) =>
            to === second && data.startsWith(known.allowance) ? word(after ? 9n : 0n) : word(5n),
        }).provide(
          Tx.preview(
            { to: second, data: `0x095EA7B3${word(spender).toUpperCase()}${word(9n)}` },
            { from: alice },
          ),
        );
      const { approvals } = yield* approving(bob);
      assert.deepStrictEqual(approvals, [
        { _tag: "Token", token: second, spender: bob, amount: 9n },
      ]);
      assert.deepStrictEqual((yield* approving(alice)).approvals, []);
    }),
  );

  it.effect("an approval for nobody, for the account itself or by somebody else is not one", () =>
    Effect.gen(function* () {
      const none = node({
        logs: () => [
          log(first, [known.Approval, word(alice), word(0n)]),
          log(first, [known.Approval, word(alice), word(0n), word(7n)], ""),
          log(first, [known.Approval, word(alice), word(alice)]),
          log(first, [known.Approval, word(bob), word(alice)]),
          // an amount that is the digits of the account
          log(first, [known.Approval, word(bob), word(second)], word(alice)),
          log(first, [known.ApprovalForAll, word(bob), word(alice)]),
        ],
        finds: still,
      });
      const { approvals, unread } = yield* none.provide(Tx.preview(pay, { from: alice }));
      assert.deepStrictEqual([approvals, unread, none.requests.length], [[], [], 1]);
    }),
  );

  it.effect("the logs of ether are no token, and cost no second request", () =>
    Effect.gen(function* () {
      const sent = node({ logs: () => [received(Ev.ether)], finds: still });
      const { changes, unread } = yield* sent.provide(
        Tx.preview(pay, { from: alice, metadata: true }),
      );
      assert.deepStrictEqual([changes, unread, sent.requests.length], [[], [], 1]);
    }),
  );

  it.effect("asks once when the events are of others, or are not those of a token", () =>
    Effect.gen(function* () {
      const quiet = node({
        logs: () => [
          log(first, [known.Transfer, word(bob), word(first)]),
          // an event that names the account, and is none of those of tokens
          log(first, [`0x${"8c".repeat(32)}`, word(alice), word(bob)]),
          log(first, [word(alice)]),
          log(first, []),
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

  it.effect("a symbol as a page can show it, and none for what is no text", () =>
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
              changes.flatMap((change) =>
                change._tag === "Token" ? [change.symbol, change.decimals] : [],
              ),
            ),
          );
      const text = (value: string) => {
        const hex = Buffer.from(value).toString("hex");
        const padded = hex.padEnd(Math.ceil(hex.length / 64) * 64, "0");
        return word(32n) + word(BigInt(hex.length / 2)) + padded;
      };
      const none = undefined;
      assert.deepStrictEqual(yield* nameOf(text("USD"), word(6n)), ["USD", 6]);
      assert.deepStrictEqual(yield* nameOf("ff".repeat(40), word(256n)), [none, none]);
      assert.deepStrictEqual(yield* nameOf("reverts", "reverts"), [none, none]);
      assert.deepStrictEqual(yield* nameOf("55".repeat(32), ""), ["U".repeat(32), none]);
      assert.deepStrictEqual(yield* nameOf(text(""), word(0n)), [none, 0]);
      assert.deepStrictEqual(yield* nameOf("00".repeat(32), word(0n)), [none, 0]);
      assert.deepStrictEqual(yield* nameOf(text(" \n"), word(0n)), [none, 0]);
      // a line of its own, text that runs the other way, and a character that shows nothing
      const unseen = String.fromCodePoint(0x0a, 0x202e, 0x200b, 0x3164, 0x34f, 0xfe0f, 0x2800);
      assert.deepStrictEqual(yield* nameOf(text(`US${unseen}DC`), word(6n)), ["USDC", 6]);
      assert.deepStrictEqual(yield* nameOf(text(unseen), word(6n)), [none, 6]);
      const long = yield* nameOf(text("🦄".repeat(33)), word(6n));
      assert.deepStrictEqual(long, [`${"🦄".repeat(32)}…`, 6]);
    }),
  );

  it.effect("fails in words when the balances are not read, and says nothing half right", () =>
    Effect.gen(function* () {
      const said = (options: Partial<Parameters<typeof node>[0]>) =>
        node({ logs: () => [], ...options })
          .provide(Effect.flip(Tx.preview(pay, { from: alice })))
          .pipe(
            Effect.map((error) => {
              assert(error._tag === "TxUnsupported");
              assert.strictEqual(error.reason._tag, "Simulation");
              const [, why] =
                /^The calls cannot be previewed: (.*)\. `Tx\.simulate` runs them without reading what they move$/.exec(
                  error.message,
                ) ?? [];
              return why;
            }),
          );
      // the state override is ignored: no code answers at that address
      assert.strictEqual(
        yield* said({ reader: { returnData: "0x" } }),
        "the node did not run the code that reads the balances",
      );
      // it answers in the form of that code, with no balance in it
      assert.strictEqual(
        yield* said({ finds: ({ data }) => (data === `0x${word(alice)}` ? "" : undefined) }),
        "the node did not run the code that reads the balances",
      );
      assert.strictEqual(
        yield* said({ call: { logs: undefined } }),
        "the node gives no logs, which say what moves",
      );
      const much =
        "reading what the contracts of the calls hold takes more gas than the node gives";
      assert.strictEqual(
        yield* said({
          reader: {
            status: "0x0",
            returnData: "0x",
            error: { code: -32000, message: "out of gas" },
          },
        }),
        `${much} (out of gas)`,
      );
      // the reads before the calls left none for what comes after them
      for (const fails of [
        { code: -38013, message: "intrinsic gas too low" },
        { code: -38015, message: "block gas limit reached" },
      ]) {
        assert.strictEqual(yield* said({ fails }), `${much} (${fails.message})`);
      }
    }),
  );
});
