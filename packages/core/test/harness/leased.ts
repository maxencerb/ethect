/**
 * Anvils that stay up from one test to the next. To start one takes fifty times as long as to put
 * one back, so a test leases a node, and the next test that wants the same options has it after.
 *
 * A leased node is a new one: no block, no transaction, no setting of the test before is left.
 * `anvil_reset` puts back most of it, and `cleaned` does the rest. A node logs each request it is
 * asked, whatever the transport: one that was asked for something that is not known to be put
 * back is stopped, and the test gets another. So a test may do anything to its node.
 *
 * One thing differs from a node that has just started: the time of its first block, which is when
 * the node did start. The blocks after it have the time of the clock.
 */
import { NodeServices } from "@effect/platform-node";
import { Effect, Exit, Layer, Schedule, Scope, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { ChildProcessSpawner } from "effect/process";
import { anvil } from "../../src/chains.ts";
import { Transport } from "../../src/index.ts";
import { Anvil, Eth, Txpool } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";

/** The requests that change a node, and that `cleaned` takes back. Those that are not here are not. */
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

/** The options that `anvil_reset` keeps. A node with any other is started for one test alone. */
const KEPT_OPTIONS = new Set([
  "--auto-impersonate",
  "--chain-id",
  "--hardfork",
  "--network",
  "--number",
  "--steps-tracing",
  "--timestamp",
]);

/** The base fee of the first block, in wei. */
const FIRST_BASE_FEE = 1_000_000_000n;

interface Kept {
  readonly node: AnvilNode.AnvilNode["Service"];
  readonly life: Scope.Closeable;
  /** What it logged since it was last cleaned. */
  readonly log: { text: string };
  /** The number of its first block. */
  readonly first: bigint;
}

/** The nodes no test has, by their options. The modules of a worker live as long as it does. */
const idle = new Map<string, Array<Kept>>();

/** The platform, with a copy of what each process prints. */
const listening = (log: { text: string }) =>
  Layer.effect(ChildProcessSpawner.ChildProcessSpawner)(
    Effect.map(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
      ChildProcessSpawner.make((command) =>
        Effect.map(spawner.spawn(command), (handle) => {
          const decoder = new TextDecoder();
          const all = Stream.tap(handle.all, (bytes) =>
            Effect.sync(() => void (log.text += decoder.decode(bytes, { stream: true }))),
          );
          return ChildProcessSpawner.makeHandle({ ...handle, all });
        }),
      ),
    ),
  ).pipe(Layer.provideMerge(NodeServices.layer));

/** Runs `effect` against a node, on a transport of its own that does not check its chain id. */
const on = ({ httpUrl }: AnvilNode.AnvilNode["Service"]) =>
  Effect.provide(
    Transport.http(httpUrl)(anvil).transport.pipe(Layer.provide(FetchHttpClient.layer)),
  );

/** Where `cleaned` resets a node, in its log. A test that resets one asks for nothing before. */
const RESET = /^anvil_setNextBlockBaseFeePerGas\s+anvil_reset$/m;

/** The requests in a log, in order: each is a line of its own. */
const asked = (log: string): ReadonlyArray<string> => log.match(/^[a-z]+\d*_\w+$/gm) ?? [];

/** Asks again, a thousand times a second, until it is so. */
const until =
  <A>(isSo: (value: A) => boolean) =>
  <E, R>(asking: Effect.Effect<A, E, R>) =>
    Effect.repeat(asking, { until: isSo, schedule: Schedule.spaced("1 millis") });

/** Whether a node may be mining still: it mines what it is sent after it has answered. */
const isMining = Effect.gen(function* () {
  const { pending } = yield* Txpool.status();
  return Number(pending) > 0 && (yield* Anvil.getAutomine());
});

/** Makes a node new. Gives whether it is: one that is not has to be stopped. */
const cleaned = ({ node, log, first }: Kept, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    // what can never be mined waits for good: that node is not cleaned
    yield* isMining.pipe(
      until((isMining) => !isMining),
      Effect.timeout("200 millis"),
    );
    // the first block is made again, with the base fee of the next one
    yield* Anvil.setNextBlockBaseFeePerGas(FIRST_BASE_FEE);
    yield* Anvil.reset();
    // the log comes through a pipe, after the answer
    const before = yield* Effect.sync(() => RESET.exec(log.text)).pipe(
      until((reset) => reset !== null),
      Effect.map((reset) => asked(log.text.slice(0, reset!.index))),
    );
    const isTakenBack = (method: string) => !/^(anvil|evm)_/.test(method) || TAKEN_BACK.has(method);
    if (!before.every(isTakenBack)) return false;
    if (before.includes("evm_setAutomine")) yield* Anvil.setAutomine(true);
    // the clock starts again at the first block: a node that was given its time wants that
    if (!args.includes("--timestamp")) yield* Anvil.setTime(BigInt(Math.floor(Date.now() / 1000)));
    // nothing the test had sent arrived in between
    const [number, { pending, queued }] = yield* Effect.all([Eth.blockNumber(), Txpool.status()]);
    log.text = "";
    return number === first && Number(pending) + Number(queued) === 0;
  }).pipe(
    on(node),
    Effect.timeout("2 seconds"),
    // a node that does not answer is not a new one either
    Effect.orElseSucceed(() => false),
  );

const stop = ({ life }: Kept) => Scope.close(life, Exit.void);

const started = Effect.fnUntraced(function* (options: AnvilNode.Options) {
  const life = yield* Scope.make();
  const log = { text: "" };
  // without `-v`, an anvil since 1.11 logs no request
  const args = [...(options.args ?? []), "-v"];
  const node = yield* AnvilNode.make({ ...options, args }).pipe(
    Scope.provide(life),
    Effect.provide(listening(log)),
    Effect.onError((cause) => Scope.close(life, Exit.failCause(cause))),
  );
  const first = yield* Eth.blockNumber().pipe(on(node), Effect.orDie);
  log.text = "";
  return { node, life, log, first } satisfies Kept;
});

/** An anvil for as long as the scope is open. It is a new one, for all that a test can see. */
export const make = Effect.fnUntraced(function* (options: AnvilNode.Options = {}) {
  const { args = [] } = options;
  const key = JSON.stringify(options);
  const nodes = idle.get(key) ?? [];
  idle.set(key, nodes);
  const lease = Effect.gen(function* () {
    // the one that has waited longest: nothing is on its way to it any more
    for (let kept = nodes.shift(); kept !== undefined; kept = nodes.shift()) {
      if (yield* cleaned(kept, args)) return kept;
      yield* stop(kept);
    }
    return yield* started(options);
  });
  const isKept = args.every((arg) => !arg.startsWith("-") || KEPT_OPTIONS.has(arg));
  const { node } = yield* Effect.acquireRelease(lease, (kept) =>
    isKept ? Effect.sync(() => void nodes.push(kept)) : stop(kept),
  );
  return node;
});

/** {@link make}, as a layer. */
export const layer = (options?: AnvilNode.Options) =>
  Layer.effect(AnvilNode.AnvilNode)(make(options));
