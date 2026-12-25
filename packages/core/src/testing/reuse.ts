/**
 * Anvils that stay up from one scope to the next: what `AnvilNode.make({ reuse: true })` gives.
 *
 * ```text
 * a scope opens    an idle node of the same options is cleaned and taken, or one is started
 * a scope closes   the node is idle again
 *
 * to clean         txpool_status, until nothing is mined any more
 *                  anvil_setNextBlockBaseFeePerGas(1 gwei)   the first block is made with it
 *                  anvil_reset()                             the chain, the pool and the accounts
 *                  web3_sha3("0x")                           marks the reset in the log of the node
 *                  evm_setAutomine(true)                     when it was asked for
 *                  evm_setTime(now)                          the clock is behind after a reset
 *                  eth_blockNumber, txpool_status            nothing else has come in
 * ```
 *
 * A node logs each request it is asked, whatever the transport. One that was asked for something
 * that is not known to be put back is stopped. So is one whose test ended with a request that had no
 * answer: it is not in the log yet, and would be of the next test.
 */
import {
  Clock,
  Context,
  Duration,
  Effect,
  Exit,
  type FileSystem,
  Option,
  Schedule,
  Scope,
} from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import { anvil } from "../chains/anvil.ts";
import { getAutomine, setAutomine } from "../rpc/namespaces/anvil/mining.ts";
import { reset } from "../rpc/namespaces/anvil/fork.ts";
import { setNextBlockBaseFeePerGas } from "../rpc/namespaces/anvil/chain.ts";
import { setTime } from "../rpc/namespaces/anvil/time.ts";
import { blockNumber } from "../rpc/namespaces/eth/client.ts";
import * as Txpool from "../rpc/namespaces/Txpool.ts";
import { sha3 } from "../rpc/namespaces/Web3.ts";
import { isRead } from "../transport/methods.ts";
import * as Transport from "../transport/Transport.ts";
import { wrap } from "../transport/wrap.ts";
import type { AnvilError } from "./anvilError.ts";
import type { AnvilNode, Options } from "./AnvilNode.ts";

type Node = AnvilNode["Service"];
type Platform = ChildProcessSpawner | FileSystem.FileSystem;

/**
 * The requests of `anvil_` and `evm_` that leave nothing once a node is cleaned. A node that was
 * asked for one that is not here is stopped.
 */
const TAKEN_BACK = new Set([
  "anvil_addBalance",
  "anvil_dealERC20",
  "anvil_dropAllTransactions",
  "anvil_dropTransaction",
  "anvil_dumpState",
  "anvil_getAutomine",
  "anvil_getBlobByHash",
  "anvil_getBlobsByTransactionHash",
  "anvil_getGenesisTime",
  "anvil_getIntervalMining",
  "anvil_getLastBlockWallTime",
  "anvil_getMiningPaused",
  "anvil_metadata",
  "anvil_mine",
  "anvil_nodeInfo",
  "anvil_removePoolTransactions",
  "anvil_reorg",
  "anvil_rollback",
  "anvil_setBalance",
  "anvil_setChainId",
  "anvil_setCode",
  "anvil_setCoinbase",
  "anvil_setERC20Allowance",
  "anvil_setERC20Balance",
  "anvil_setNextBlockBaseFeePerGas",
  "anvil_setNonce",
  "anvil_setStorageAt",
  "evm_increaseTime",
  "evm_mine",
  "evm_mine_detailed",
  "evm_revert",
  "evm_setAutomine",
  "evm_setBlockGasLimit",
  "evm_setNextBlockTimestamp",
  "evm_setTime",
  "evm_snapshot",
]);

/** The arguments a reset keeps. A node started with any other has one user. */
const KEPT_ARGUMENTS = new Set([
  "--accounts",
  "--auto-impersonate",
  "--balance",
  "--chain-id",
  "--gas-limit",
  "--hardfork",
  "--mnemonic",
  "--network",
  "--number",
  "--steps-tracing",
  "--timestamp",
]);

/** The base fee of the first block, in wei. */
const FIRST_BASE_FEE = 1_000_000_000n;

interface Kept {
  readonly node: Node;
  readonly life: Scope.Closeable;
  /** What it was asked since it was last cleaned, in order. */
  asked: Array<string>;
}

/** The nodes no scope has, by their options: for as long as this module is loaded. */
const idle = new Map<string, Array<Kept>>();

/**
 * The nodes whose test left a request without an answer: it may still be read after the reset, and
 * the next test would get it. A read changes nothing, so it is not counted.
 */
const unanswered = new WeakSet<Node>();

/** Notes what a transport asks `node` for and gets no answer to: given up, or lost. */
export const noting = (node: Node) =>
  wrap({
    request: (request, next) =>
      isRead(request.method)
        ? next(request)
        : Effect.onExit(next(request), (exit) =>
            Exit.isSuccess(exit) ||
            Option.exists(Exit.findErrorOption(exit), ({ _tag }) => _tag === "RpcError")
              ? Effect.void
              : Effect.sync(() => void unanswered.add(node)),
          ),
  });

/** A method, alone on its line, as a node logs it. */
const METHOD = /^[a-z]+\d*_\w+$/;

/**
 * Asks a node on the clock and with the `fetch` of the platform: those of a test may stand still.
 */
const on = (node: Node) => {
  const real = Context.empty().pipe(
    Context.add(Clock.Clock, Context.get(Context.empty(), Clock.Clock)),
    Context.add(FetchHttpClient.Fetch, globalThis.fetch),
  );
  return <A, E>(asking: Effect.Effect<A, E, Transport.Transport>) =>
    asking.pipe(
      Effect.provide(Transport.http(node.httpUrl)(anvil).transport),
      Effect.provide(FetchHttpClient.layer),
      Effect.provide(real),
      Effect.withTracerEnabled(false),
    );
};

/** Asks again, a thousand times a second, until it is so. */
const until =
  <A>(isSo: (value: A) => boolean) =>
  <E, R>(asking: Effect.Effect<A, E, R>) =>
    Effect.repeat(asking, { until: isSo, schedule: Schedule.spaced("1 millis") });

/** Whether a node may be mining still: it mines what it is sent after it has answered. */
const isMining = Effect.gen(function* () {
  const { pending } = yield* Txpool.status();
  return Number(pending) > 0 && (yield* getAutomine());
});

/** Where the last two requests of a reset are in the log, or -1. Nobody else asks for that pair. */
const endOf = (asked: ReadonlyArray<string>) =>
  asked.findIndex((method, at) => method === "anvil_reset" && asked[at + 1] === "web3_sha3");

/** Makes a node new. Gives whether it is: one that is not has to be stopped. */
const cleaned = (kept: Kept, args: ReadonlyArray<string>): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    // what can never be mined waits for good: that node is not cleaned. One that is slow to say that
    // nothing waits is
    if (yield* isMining)
      yield* isMining.pipe(
        until((isMining) => !isMining),
        Effect.timeout("200 millis"),
      );
    yield* setNextBlockBaseFeePerGas(FIRST_BASE_FEE);
    yield* reset();
    yield* sha3("0x");
    // the log comes through a pipe, after the answers
    const end = yield* Effect.sync(() => endOf(kept.asked)).pipe(until((end) => end !== -1));
    const before = kept.asked.slice(0, end);
    const isTakenBack = (method: string) => !/^(anvil|evm)_/.test(method) || TAKEN_BACK.has(method);
    if (!before.every(isTakenBack)) return false;
    if (before.includes("evm_setAutomine")) yield* setAutomine(true);
    // the clock starts again at the first block: a node that was given its time wants that
    if (!args.includes("--timestamp")) yield* setTime(BigInt(Math.floor(Date.now() / 1000)));
    const [number, { pending, queued }] = yield* Effect.all([blockNumber(), Txpool.status()]);
    kept.asked = [];
    const given = args.indexOf("--number");
    const first = given === -1 ? 0n : BigInt(args[given + 1]!);
    return number === first && Number(pending) + Number(queued) === 0;
  }).pipe(
    Effect.timeout("2 seconds"),
    // a node that does not answer is not a new one either
    Effect.catchCause(() => Effect.succeed(false)),
    on(kept.node),
  );

const stop = ({ life }: Kept) => Scope.close(life, Exit.void);

/** A node for as long as the scope is open: one that was given back, as new, or one of its own. */
export const reused = (
  options: Options,
  start: (
    options: Options,
    heard: (line: string) => void,
  ) => Effect.Effect<Node, AnvilError, Platform | Scope.Scope>,
): Effect.Effect<Node, AnvilError, Platform | Scope.Scope> =>
  Effect.suspend(() => {
    const { args = [], binary, startTimeout } = options;
    // a time can be a bigint, which JSON does not write
    const time = startTimeout && Duration.toMillis(startTimeout);
    const key = JSON.stringify([binary, args, time]);
    const nodes = idle.get(key) ?? [];
    idle.set(key, nodes);

    const started = (
      restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>,
    ) =>
      Effect.gen(function* () {
        const life = yield* Scope.make();
        const kept: Omit<Kept, "node"> = { life, asked: [] };
        const heard = (line: string) => {
          if (METHOD.test(line)) kept.asked.push(line);
        };
        // without `-v`, an anvil since 1.11 logs no request
        const node = yield* restore(start({ ...options, args: [...args, "-v"] }, heard)).pipe(
          Scope.provide(life),
          Effect.onError((cause) => Scope.close(life, Exit.failCause(cause))),
        );
        return Object.assign(kept, { node }) satisfies Kept;
      });
    const lease = Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        // the one that has waited longest: nothing is on its way to it any more
        for (let kept = nodes.shift(); kept !== undefined; kept = nodes.shift()) {
          if (yield* cleaned(kept, args)) return kept;
          yield* stop(kept);
        }
        return yield* started(restore);
      }),
    );
    const isKept = args.every((arg) => !arg.startsWith("-") || KEPT_ARGUMENTS.has(arg));
    return Effect.acquireRelease(
      lease,
      (kept) =>
        Effect.suspend(() =>
          isKept && !unanswered.has(kept.node)
            ? Effect.sync(() => void nodes.push(kept))
            : stop(kept),
        ),
      { interruptible: true },
    ).pipe(Effect.map(({ node }) => node));
  });
