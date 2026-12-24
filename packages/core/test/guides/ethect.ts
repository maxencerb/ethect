/**
 * `ethect.tsx`, the file the browser guides share, run without React.
 *
 * The layers, the runtime and `run` are the ones of the page. Three things differ: the wallets
 * are those of a test and not of a browser, the node is the anvil of the harness, and its
 * blocks are polled every 10 ms so that a test does not wait for the pace of a chain.
 *
 * A hook is run as what it does to a state: `useStream` gives every value its component would
 * have rendered with, and the cleanup of its `useEffect`. No component is rendered here: the
 * snippet gate of the docs app compiles them.
 */
import { type Duration, Effect, Fiber, Layer, ManagedRuntime, Semaphore, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { anvil as local } from "../../src/chains.ts";
import { Block, Connection, Signer, Transport, TransportError, Wallets } from "../../src/index.ts";
import { AnvilNode, type TestWallet } from "../../src/testing.ts";

interface Options {
  /** The `document` of the page. Without one, the page is loaded on a server. */
  readonly document?: { cookie: string } | undefined;
  /** How long a remembered wallet is waited for. A test of a wallet that is gone waits less. */
  readonly reconnectTimeout?: Duration.Input;
  /** The methods the node does not answer, asked at each request. */
  readonly away?: (method: string) => boolean;
}

const building = Semaphore.makeUnsafe(1);

/**
 * `Connection.remembered()`, which finds this `document` and keeps it. The tests of a suite run
 * side by side, and there is one `globalThis`: each has it while its connection is built.
 */
const remembered = ({ document, ...options }: Options) =>
  Layer.effectContext(
    Effect.acquireUseRelease(
      Effect.sync(() => document && Object.assign(globalThis, { document })),
      () => Layer.build(Connection.remembered(options)),
      () => Effect.sync(() => void Reflect.deleteProperty(globalThis, "document")),
    ).pipe(Semaphore.withPermit(building)),
  );

/** `Also` is what the layer of the wallets gives beside them: `SafeApp`, in the guide of a Safe. */
export const ethect = <Also = never>(
  wallets: Layer.Layer<Wallets.Wallets | Also>,
  { away = () => false, ...options }: Options = {},
) =>
  Effect.gen(function* () {
    const node = yield* AnvilNode.AnvilNode;
    // The app, read from the bottom up.
    const App = Signer.connected().pipe(
      Layer.provideMerge(remembered(options)),
      Layer.provideMerge(wallets),
      Layer.provideMerge(Transport.layer(local.pipe(Transport.http(node.httpUrl)))),
      Layer.provide(FetchHttpClient.layer),
    );
    type Services = Layer.Success<typeof App>;
    const silent = new TransportError.TransportError({
      reason: { _tag: "Unreachable" },
      message: "The node is away",
    });
    const quickly = <A, E>(effect: Effect.Effect<A, E, Services>) =>
      effect.pipe(
        Effect.updateService(Transport.Transport, (node) => ({
          ...node,
          request: (method, params) =>
            Effect.suspend(() =>
              away(method) ? Effect.fail(silent) : node.request(method, params),
            ),
        })),
        Effect.provideService(Block.Interval, "10 millis"),
      );

    // Built once, for the life of the page. Here the page lasts as long as the test.
    const runtime = ManagedRuntime.make(App);
    yield* Effect.addFinalizer(() => runtime.disposeEffect);

    const run = <A, E>(effect: Effect.Effect<A, E, Services>) =>
      runtime.runPromiseExit(quickly(effect));

    /** `runtime.runFork`, as an effect of a hook calls it. */
    const fork = <A, E>(effect: Effect.Effect<A, E, Services>) => runtime.runFork(quickly(effect));

    /**
     * `useStream`, without React: `initial` is the first render, every `setValue` is one more,
     * and `unmount` is the cleanup of its `useEffect`.
     */
    const useStream = <A>(stream: Stream.Stream<A, never, Services>, initial: A) => {
      const renders: Array<A> = [initial];
      const fiber = fork(
        Stream.runForEach(stream, (next) => Effect.sync(() => renders.push(next))),
      );
      return { renders, unmount: () => void runtime.runFork(Fiber.interrupt(fiber)) };
    };

    return {
      runtime,
      run,
      fork,
      /** A click: the promise `run` gives, awaited. */
      click: <A, E>(effect: Effect.Effect<A, E, Services>) => Effect.promise(() => run(effect)),
      useStream,
      useWallets: () => useStream(Wallets.changes, []),
      useConnection: (initial: Connection.State) => useStream(Connection.changes, initial),
    };
  });

/** What `ethect` gives: the runtime of a page, and its hooks. */
export type Ethect<Also = never> = Effect.Success<ReturnType<typeof ethect<Also>>>;

/** What a component rendered with last. */
export const last = <A>(renders: ReadonlyArray<A>) => renders[renders.length - 1]!;

/** What the wallet was asked, method by method. */
export const asked = (wallet: TestWallet.TestWallet) =>
  Effect.map(wallet.requests, (requests) => requests.map((request) => request.method));

/** Waits for something to hold, however busy the machine is. */
export const eventually = (condition: () => boolean) =>
  Effect.repeat(Effect.sleep("5 millis"), { until: () => condition() });

/** A user who says no to the requests given, and yes to the rest. Every prompt is kept. */
export const user = (...refused: ReadonlyArray<string>) => {
  const prompts: Array<string> = [];
  let refusing = refused;
  return {
    prompts,
    /** From now on the user says yes to everything. */
    relent: () => void (refusing = []),
    approve: ({ method }: { readonly method: string }) =>
      Effect.sync(() => {
        prompts.push(method);
        return !refusing.includes(method);
      }),
  };
};

/**
 * Why something failed, in one word: the `reason` of the failure when it has one, which is a
 * word for a `SignerError` and a tagged value for an `RpcError`, and its tag otherwise.
 */
export const reasonOf = <A, E extends { readonly _tag: string }, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<string, A, R> =>
  Effect.map(Effect.flip(effect), (error) => {
    const reason: unknown = "reason" in error ? error.reason : undefined;
    if (typeof reason === "string") return reason;
    const tagged = typeof reason === "object" && reason !== null && "_tag" in reason;
    return tagged && typeof reason._tag === "string" ? reason._tag : error._tag;
  });
