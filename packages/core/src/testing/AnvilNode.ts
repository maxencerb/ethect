/**
 * A local anvil node as a scoped resource: started when its layer is built,
 * and gone, with its files, when the scope closes or the process that started
 * it dies. With `reuse`, it stays up for the next test, which gets it as new.
 *
 * It is not a public chain: it has no contract, ten accounts it signs for without a key, nobody else
 * who sends, and it mines a transaction as it comes.
 */
import { Context, Deferred, Effect, FileSystem, Layer, Redacted, Stream } from "effect";
import type { Duration, Scope } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Socket from "effect/socket/Socket";
import type { Reader } from "../call/Reader.ts";
import * as Chain from "../chain/Chain.ts";
import { anvil } from "../chains/anvil.ts";
import * as Transport from "../transport/Transport.ts";
import { without } from "../transport/cleaning.ts";
import { whyOf } from "../transport/why.ts";
import { AnvilError } from "./anvilError.ts";
import { noting, reused } from "./reuse.ts";

// What a test does to a node that runs: each is a few requests to anvil, over the transport in
// context.
export { AnvilError as Error } from "./anvilError.ts";
export { placeDelegate } from "./delegate.ts";
export { placeMulticall3 } from "./multicall3.ts";
export { placeSafe, type PlaceSafeOptions } from "./safeContracts.ts";
export { reorg } from "./reorg.ts";

/** Where a running anvil listens. */
export class AnvilNode extends Context.Service<
  AnvilNode,
  {
    /** The HTTP JSON-RPC endpoint, `http://127.0.0.1:<port>`. */
    readonly httpUrl: string;
    /** The WebSocket JSON-RPC endpoint, on the same port. */
    readonly wsUrl: string;
    /** The path of the IPC socket. */
    readonly ipcPath: string;
  }
>()("@ethect/core/testing/AnvilNode") {}

/** How to start anvil. */
export interface Options {
  /** The anvil binary. Defaults to `anvil` on the `PATH`. */
  readonly binary?: string;
  /** Extra command line arguments, such as `["--block-time", "1"]` or a fork URL. */
  readonly args?: ReadonlyArray<string>;
  /** How long anvil may take to say it listens. Defaults to 30 seconds: a busy machine is slow. */
  readonly startTimeout?: Duration.Input;
  /**
   * Whether the node outlives its scope, for the next one that asks for the same options. A node
   * takes 50 ms to start and a few to put back: for a suite that builds its layer for each test.
   *
   * - One test has it at a time, and gets it at its first block, with nothing left of the test
   *   before: no transaction, balance, code, nonce, fee or time that was set.
   * - One that was asked for something that is not put back (an impersonation, a block timer, a
   *   pause, `Anvil.loadState`, `Anvil.reset`), or that no longer answers, is stopped, and the test
   *   gets another. So is one whose test ended while a request that is no read had no answer, over
   *   {@link http} or {@link webSocket}. So is one started with an argument other than `--chain-id`,
   *   `--hardfork`, `--auto-impersonate`, `--accounts`, `--balance`, `--mnemonic`, `--gas-limit`,
   *   `--number`, `--timestamp`, `--network` or `--steps-tracing`: a fork is started for each test.
   * - Block 0 keeps the time its node started at.
   * - The nodes stop with the process, or the worker of the test runner. They keep it open: a script
   *   that uses this does not end by itself.
   *
   * Default `false`.
   */
  readonly reuse?: boolean;
}

// Runs anvil under a shell that outlives nothing: it stops anvil and removes
// the node's directory when it is signalled (the scope closed) or when its
// stdin reaches end of file (the process holding the other end died, however
// it died). `$1` is the directory, the rest is the anvil command line.
const supervisor = `
dir=$1; shift
command -v "$1" >/dev/null || exit 127
exec 3<&0
"$@" 3<&- &
anvil=$!
( cat <&3 >/dev/null 2>&1; kill "$anvil" 2>/dev/null ) &
watcher=$!
trap 'kill "$anvil" 2>/dev/null' TERM INT HUP
wait "$anvil"
status=$?
wait "$anvil" 2>/dev/null
kill "$watcher" 2>/dev/null
rm -rf "$dir"
exit "$status"
`;

const notInstalled = (binary: string) =>
  `Could not find the anvil binary "${binary}". Install Foundry (https://getfoundry.sh): ` +
  "curl -L https://foundry.paradigm.xyz | bash && foundryup";

const LISTENING = /^Listening on (.+):(\d+)$/;

// Where to dial a node: where it listens, or the loopback when that is every address.
const dialable = (host: string) =>
  host === "0.0.0.0" ? "127.0.0.1" : host === "[::]" ? "[::1]" : host;

/** The arguments that hold a key: what comes after the flag, or after its `=`. */
const SECRET = /^(-f|--fork-url|--rpc-url|--fork-header|-m|--mnemonic)(?:=(.*))?$/s;

/** Writes a text without the secrets of a command line: anvil repeats them, and so does a node. */
const withoutSecrets = (args: ReadonlyArray<string>) => {
  const writes = args.flatMap((arg, at) => {
    const [, flag, said = args[at + 1]] = SECRET.exec(arg) ?? [];
    if (flag === undefined || said === undefined) return [];
    // `https://rpc.example.com/my-key@19000000` starts from that block
    const secret = Redacted.make(said.replace(/@\d+$/, ""), { label: flag });
    return [without(secret, { [flag]: secret })];
  });
  return (text: string) => writes.reduce((written, write) => write(written), text);
};

/** Starts a node, which stops when the scope closes. `heard` gets each line it prints from then on. */
const start = (
  options: Options,
  heard?: (line: string) => void,
): Effect.Effect<
  AnvilNode["Service"],
  AnvilError,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Scope.Scope
> =>
  Effect.gen(function* () {
    const { binary = "anvil", args = [], startTimeout = "30 seconds" } = options;
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const lines: Array<string> = [];
    const fail = (message: string, cause?: unknown) =>
      new AnvilError({ message, output: withoutSecrets(args)(lines.join("\n")), cause });
    // the error of a process holds its command line
    const unspawned = (message: string) => (cause: unknown) =>
      fail(`${message}: ${withoutSecrets(args)(whyOf(cause))}`);

    // Under /tmp, not the platform's temporary directory: the path of a Unix
    // socket is limited to about 100 bytes.
    const directory = yield* fs
      .makeTempDirectoryScoped({ directory: "/tmp", prefix: "ethect-anvil-" })
      .pipe(Effect.mapError((cause) => fail("Could not create a directory for anvil", cause)));
    const ipcPath = `${directory}/anvil.ipc`;

    const handle = yield* spawner
      .spawn(
        ChildProcess.make(
          "sh",
          ["-c", supervisor, "sh", directory, binary, "--port", "0", "--ipc", ipcPath, ...args],
          { forceKillAfter: "2 seconds" },
        ),
      )
      .pipe(Effect.mapError(unspawned("Could not start a shell to run anvil")));

    // anvil logs every request: its output is read for as long as it runs, and
    // kept only until it says where it listens.
    const listening = yield* Deferred.make<string>();
    yield* handle.all.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runForEach((line) =>
        Effect.suspend(() => {
          if (Deferred.isDoneUnsafe(listening)) return Effect.sync(() => heard?.(line));
          lines.push(line);
          const match = LISTENING.exec(line);
          return match === null
            ? Effect.void
            : Deferred.succeed(listening, `${dialable(match[1]!)}:${match[2]}`);
        }),
      ),
      Effect.ignore,
      Effect.forkScoped,
    );

    const exited = handle.exitCode.pipe(
      Effect.matchEffect({
        onFailure: (cause) => Effect.fail(unspawned("anvil could not be watched")(cause)),
        onSuccess: (code) =>
          Effect.fail(
            fail(
              code === 127
                ? notInstalled(binary)
                : `anvil exited with code ${code} before listening`,
            ),
          ),
      }),
    );
    const host = yield* Deferred.await(listening).pipe(
      Effect.raceFirst(exited),
      Effect.timeoutOrElse({
        duration: startTimeout,
        orElse: () => Effect.fail(fail("anvil did not say which port it listens on in time")),
      }),
    );
    return { httpUrl: `http://${host}`, wsUrl: `ws://${host}`, ipcPath };
  });

/**
 * Starts anvil on a port the OS assigns and waits until it accepts requests.
 * Every node has its own port, IPC socket and chain, so nodes never interfere.
 * With `reuse`, it is one that a test before gave back, as new, when there is one.
 */
export const make = (
  options: Options = {},
): Effect.Effect<
  AnvilNode["Service"],
  AnvilError,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Scope.Scope
> => (options.reuse ? reused(options, start) : start(options));

/** A layer providing an {@link AnvilNode} of its own to whoever builds it. */
export const layer = (
  options?: Options,
): Layer.Layer<
  AnvilNode,
  AnvilError,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem
> => Layer.effect(AnvilNode)(make(options));

/**
 * A chain on a node that starts from nothing. What is read of it is kept by its transport, never by
 * chain: a contract of one test is not that of the next.
 */
const fresh = (chain: Chain.Chain) => Chain.make({ ...chain, local: true });

/**
 * The transport of the {@link AnvilNode} in context, over HTTP: what a test provides to run a
 * program against it. The node is on this machine: it is asked with `FetchHttpClient.layer`, and
 * no `HttpClient` has to be given.
 *
 * With a chain, the program is told it is on that one, and the node has to say so too:
 * `AnvilNode.layer({ args: ["--chain-id", "8453"] })` for `AnvilNode.http(base)`.
 */
export const http = (
  chain: Chain.Chain = anvil,
): Layer.Layer<Transport.Transport | Transport.Chains | Reader, never, AnvilNode> =>
  Layer.unwrap(
    AnvilNode.useSync((node) =>
      Transport.layer(fresh(chain).pipe(Transport.http(node.httpUrl), noting(node))),
    ),
  ).pipe(Layer.provide(FetchHttpClient.layer), Layer.orDie);

/**
 * The same over a WebSocket, which pushes blocks and logs: {@link http} polls for them. It is the
 * global `WebSocket`.
 */
export const webSocket = (
  chain: Chain.Chain = anvil,
): Layer.Layer<
  Transport.Transport | Transport.Subscriptions | Transport.Chains | Reader,
  never,
  AnvilNode
> =>
  Layer.unwrap(
    AnvilNode.useSync((node) =>
      Transport.layer(fresh(chain).pipe(Transport.webSocket(node.wsUrl), noting(node))),
    ),
  ).pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal), Layer.orDie);
