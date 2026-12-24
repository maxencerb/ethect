/**
 * What the tests of the OP Stack share: Ethereum, an anvil with the contracts of the bridges of
 * Base and of OP Mainnet as they were in one block, and a node of each of the two chains.
 *
 * The contracts are the real ones: their code and their storage were read from Ethereum in block
 * 26,696,540, on 2026-12-24, those that the tests touch and no other. anvil derives no L2 from
 * an L1: the nodes of Base and of OP Mainnet answer what the real ones did that day, and fail
 * for the rest.
 */
import { NodeServices } from "@effect/platform-node";
import { assert, it } from "@effect/vitest";
import { readFileSync } from "node:fs";
import { Effect, Layer, type Scope } from "effect";
import { FetchHttpClient } from "effect/http";
import { base, mainnet, optimism } from "../../src/chains.ts";
import { type Address, Block, Call, type Hex, Signer, Transport, Tx } from "../../src/index.ts";
import { MintableErc20, Withdrawal } from "../../src/op-stack.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Token as Minting } from "../contract/definitions.ts";
import * as Token from "../fixtures/contracts/Token.ts";
import { deploy } from "../harness/deploy.ts";
import { alice, bob, keyOf } from "../signer/local/kit.ts";

const read = <A>(name: string): A =>
  JSON.parse(readFileSync(new URL(`../fixtures/op-stack/${name}.json`, import.meta.url), "utf8"));

/** A chain at one block, with some of its accounts. */
interface World {
  readonly chainId: number;
  readonly number: number;
  readonly timestamp: number;
  /** Each code once: several contracts share one. */
  readonly codes: ReadonlyArray<Hex.Hex>;
  readonly accounts: Readonly<
    Record<
      Address.Address,
      {
        /** Its place in `codes`. */
        readonly code?: number;
        readonly balance?: Hex.Hex;
        readonly storage?: Readonly<Record<Hex.Hex, Hex.Hex>>;
      }
    >
  >;
}

const ethereum = read<World>("ethereum");
const onBase = read<World>("base-contracts");

/** The time of the first block of the Ethereum of the tests, in Unix seconds. */
export const START = BigInt(ethereum.timestamp);

/** 32 bytes that hold a word written without its zeros. */
const word = (value: string) => `0x${value.slice(2).padStart(64, "0")}`;

/** An anvil of its own that starts where a recorded block is, with the accounts that are recorded. */
const anvilAt = (world: World, ...args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { chainId, number, timestamp, codes, accounts } = world;
    const start = [
      "--chain-id",
      `${chainId}`,
      "--number",
      `${number}`,
      "--timestamp",
      `${timestamp}`,
    ];
    const { httpUrl } = yield* AnvilNode.make({ args: [...start, "--auto-impersonate", ...args] });
    const calls = Object.entries(accounts).flatMap(([address, { code, balance, storage = {} }]) => [
      ...(code === undefined ? [] : [["anvil_setCode", address, codes[code]]]),
      ...(balance === undefined ? [] : [["anvil_setBalance", address, balance]]),
      ...Object.entries(storage).map(([slot, value]) => [
        "anvil_setStorageAt",
        address,
        word(slot),
        word(value),
      ]),
    ]);
    // one request for the hundreds of them, which a node takes as a list
    const answers = yield* Effect.promise(async () => {
      const response = await fetch(httpUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          calls.map(([method, ...params], id) => ({ jsonrpc: "2.0", id, method, params })),
        ),
      });
      return (await response.json()) as ReadonlyArray<{ readonly error?: unknown }>;
    });
    assert.deepStrictEqual(
      answers.filter(({ error }) => error !== undefined),
      [],
    );
    return Transport.http(httpUrl);
  });

/** What a node of an L2 answered, by request. */
type Answers = Readonly<Record<string, unknown>>;

/** A node that gives the recorded answer to a request, and an error to one that was not recorded. */
const replayed = (answers: Answers) =>
  Transport.eip1193({
    on: () => undefined,
    removeListener: () => undefined,
    request: ({ method, params }) => {
      const key = `${method} ${JSON.stringify(params ?? [])}`;
      return key in answers
        ? Promise.resolve(answers[key])
        : Promise.reject({ code: -32000, message: `Not recorded: ${key}` });
    },
  });

/** Signs with the key of an account of anvil. */
export const as = (account: typeof alice) => Signer.privateKey(keyOf(account));

/** Ethereum, the recorded nodes of Base and of OP Mainnet, and Alice, who signs. */
const Recorded = Layer.unwrap(
  Effect.gen(function* () {
    const chains = Transport.chains([
      mainnet.pipe(yield* anvilAt(ethereum)),
      base.pipe(replayed(read<Answers>("base"))),
      optimism.pipe(replayed(read<Answers>("optimism"))),
    ]).pipe(Layer.provide(FetchHttpClient.layer));
    return Layer.merge(chains, as(alice));
  }),
).pipe(Layer.provide(NodeServices.layer));

/**
 * Ethereum, and an anvil that runs as a chain of the OP Stack does, with the contracts Base has
 * from its first block. What Ethereum deposits does not reach it by itself: a test derives it.
 */
const Local = Layer.unwrap(
  Effect.gen(function* () {
    const [l1, l2] = yield* Effect.all(
      [anvilAt(ethereum), anvilAt(onBase, "--network", "optimism")],
      { concurrency: "unbounded" },
    );
    const chains = Transport.chains([mainnet.pipe(l1), base.pipe(l2)]).pipe(
      Layer.provide(FetchHttpClient.layer),
    );
    return Layer.merge(chains, as(alice));
  }),
).pipe(Layer.provide(NodeServices.layer));

// Each test has chains of its own. The clock is the real one, since a node is a real process.
const over =
  <R, E1>(layer: Layer.Layer<R, E1>) =>
  <A, E>(name: string, test: Effect.Effect<A, E, R | Scope.Scope>) =>
    it.live(name, () =>
      test.pipe(
        Effect.provide(layer),
        Effect.scoped,
        // over HTTP the blocks are polled: a test does not wait for the pace of a chain
        Effect.provideService(Block.Interval, "10 millis"),
      ),
    );

/** A test over Ethereum and the recorded nodes of Base and of OP Mainnet. */
export const recorded = over(Recorded);

/** A test over Ethereum and a Base that both take transactions. */
export const local = over(Local);

/** Makes a block of Ethereum at a time, in Unix seconds. What is read next is read in it. */
export const at = (timestamp: bigint) =>
  Effect.andThen(Anvil.setNextBlockTimestamp(timestamp), Anvil.mine()).pipe(Transport.on(mainnet));

/** Sends a call as an account the test has no key of: a guardian, a bridge. */
export const impersonating = (
  chain: typeof mainnet | typeof base,
  from: Address.Address,
  call: Call.Call<any, any>,
) =>
  Effect.gen(function* () {
    yield* Anvil.setBalance(from, 10n ** 18n);
    const { to, data } = yield* Call.encode(call);
    return yield* Eth.sendTransactionSync({ from, to: to!, data, gas: 5_000_000n });
  }).pipe(Transport.on(chain));

/**
 * The code of a contract with a few functions, each by its selector, that gives always the same
 * word. It reverts with no data for the others, as a contract without a function does.
 */
export const answering = (words: Readonly<Record<Hex.Hex, bigint>>): Hex.Hex => {
  const entries = Object.entries(words);
  const hex = (value: bigint | number, bytes: number) =>
    value.toString(16).padStart(2 * bytes, "0");
  // PUSH0 CALLDATALOAD PUSH1 e0 SHR, then for each: DUP1 PUSH4 selector EQ PUSH2 place JUMPI
  const first = 5 + 11 * entries.length + 3;
  const jumps = entries.map(
    ([selector], index) => `8063${selector.slice(2)}1461${hex(first + 40 * index, 2)}57`,
  );
  // JUMPDEST PUSH32 word PUSH0 MSTORE PUSH1 20 PUSH0 RETURN
  const answers = entries.map(([, word]) => `5b7f${hex(word, 32)}5f5260205ff3`);
  return `0x5f3560e01c${jumps.join("")}5f5ffd${answers.join("")}`;
};

/** cbETH of the recorded Base. */
export const CBETH = "0x2ae3f1ec7f1f5012cfeab0185bfc7aa3cf0dec22" as Address.Address;

/** Puts a token where the one CBETH stands for is on Ethereum, with 1,000 of it for Alice. */
export const paired = Effect.gen(function* () {
  const token = yield* MintableErc20(CBETH).remoteToken().pipe(Transport.on(base));
  yield* Effect.gen(function* () {
    yield* Anvil.setCode(token, yield* Eth.getCode(yield* deploy(Token), "latest"));
    yield* Tx.send(Minting(token).mint(alice.address, 1_000n));
  }).pipe(Transport.on(mainnet));
  return token;
});

/** Where a withdrawal stands on the anvil. */
export const statusOf = (withdrawal: Withdrawal.Withdrawal) =>
  Withdrawal.status(withdrawal).pipe(Transport.on(mainnet));

/** The first slot of a game: when it was made, when it ended, then what came out of it. */
const FIRST = `0x${"00".repeat(32)}` as const;

/** Writes the end of a game: 1 for a false claim, and 2 for a true one. */
export const settled = (game: Address.Address, status: 1 | 2, when: bigint) =>
  Effect.gen(function* () {
    const slot = BigInt(yield* Eth.getStorageAt(game, FIRST, "latest"));
    const ended = slot | (BigInt(status) << 128n) | (when << 64n);
    yield* Anvil.setStorageAt(game, FIRST, `0x${ended.toString(16).padStart(64, "0")}`);
  }).pipe(Transport.on(mainnet));

/** Proves a withdrawal on the anvil with games, as whoever signs. */
export const proven = (
  withdrawal: Withdrawal.Withdrawal,
  games: readonly [Withdrawal.Game, ...Array<Withdrawal.Game>],
) =>
  Withdrawal.prove(withdrawal, games).pipe(
    Transport.on(withdrawal.chainId),
    Effect.flatMap((call) => Tx.send(call).pipe(Transport.on(mainnet))),
  );

/** The withdrawal a recorded transaction started. */
export const started = (chain: typeof base, hash: Hex.Hex) =>
  Effect.gen(function* () {
    const receipt = yield* Eth.getTransactionReceipt(hash as never);
    const [withdrawal] = yield* Withdrawal.of(chain, receipt!);
    return withdrawal!;
  }).pipe(Transport.on(chain));

export { alice, bob };
