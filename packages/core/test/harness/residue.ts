import { Effect, Fiber, Scheduler } from "effect";

/** The methods that bytes a program writes, or cuts in two, go through. */
const METHODS = ["set", "subarray", "fill"] as const;

/**
 * Runs an effect, and gives what says how many arrays of bytes still hold a secret after it. Every
 * array that is made with `new Uint8Array`, written with `set`, cut with `subarray` or wiped is
 * looked at, whoever made it, and so is what a `TextEncoder` gives: a copy that is left behind is
 * found without knowing where.
 *
 * What was asked of WebCrypto still answers after an interrupt, and its bytes are in use until
 * then. Two seconds are left for the `secrets` to go: a machine that is busy takes some of it.
 */
export const residue = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  secrets: ReadonlyArray<Uint8Array> = [],
) =>
  Effect.gen(function* () {
    const seen = new Set<ArrayBufferLike>();
    const left = (secret: Uint8Array) =>
      [...seen].filter((buffer) => Buffer.from(buffer as ArrayBuffer).includes(secret)).length;
    const gone = Effect.gen(function* () {
      for (let tries = 0; tries < 400 && secrets.some((secret) => left(secret) > 0); tries++)
        yield* Effect.sleep(5);
    });
    // The library makes no `Buffer`. Node cuts the small ones out of memory that they share, and the
    // secrets of the test may be in it.
    const see = <T extends Uint8Array>(array: T): T => {
      if (array.byteLength < 2 ** 16 && !Buffer.isBuffer(array)) seen.add(array.buffer);
      return array;
    };
    const Bytes = globalThis.Uint8Array;
    const bytes = Object.getPrototypeOf(Bytes.prototype);
    const real = METHODS.map((method) => [method, bytes[method]] as const);
    const text = TextEncoder.prototype;
    // oxlint-disable-next-line typescript/unbound-method -- called on the encoder it is asked of
    const { encode } = text;
    const start = Effect.sync(() => {
      const Seen: typeof Bytes = new Proxy(Bytes, {
        construct: (of, args, asked) =>
          see(Reflect.construct(of, args, asked === Seen ? of : asked)),
      });
      globalThis.Uint8Array = Seen;
      for (const [method, run] of real)
        bytes[method] = function (this: Uint8Array, ...args: ReadonlyArray<unknown>) {
          return run.apply(see(this), args);
        };
      text.encode = function (value) {
        return see(encode.call(this, value));
      };
    });
    const stop = Effect.sync(() => {
      globalThis.Uint8Array = Bytes;
      for (const [method, run] of real) bytes[method] = run;
      text.encode = encode;
    });
    const value = yield* Effect.acquireUseRelease(
      start,
      () => Effect.tap(effect, gone),
      () => stop,
    );
    return { value, looked: seen.size, left };
  });

/**
 * Runs an effect again and again, interrupted at its first step, at its second, and so on up to
 * the run that ends before it is, or up to the step `last`. Gives how many were tried, and those
 * after which a copy of one of the secrets is left.
 */
export const residueOfInterrupts = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  secrets: ReadonlyArray<Uint8Array>,
  last = Infinity,
) =>
  Effect.gen(function* () {
    const real = new Scheduler.MixedScheduler();
    const leaking: Array<number> = [];
    for (let step = 1; step <= last; step++) {
      let steps = 0;
      const interrupting: Scheduler.Scheduler = {
        executionMode: "async",
        makeDispatcher: () => real.makeDispatcher(),
        shouldYield: (fiber) => {
          if (++steps === step) fiber.interruptUnsafe();
          return false;
        },
      };
      const { value: exit, left } = yield* residue(
        effect.pipe(
          Effect.provideService(Scheduler.Scheduler, interrupting),
          Effect.forkChild,
          Effect.flatMap(Fiber.await),
          // a key that WebCrypto gives is there only once it answers
          Effect.tap(Effect.sleep(5)),
        ),
        secrets,
      );
      if (secrets.some((secret) => left(secret) > 0)) leaking.push(step);
      if (steps < step) {
        // it was not interrupted: nothing but a success says that every step was tried
        yield* exit;
        return { steps, leaking };
      }
    }
    return { steps: last, leaking };
  });
