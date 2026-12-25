import { Effect } from "effect";

/** The methods that bytes a program writes, or cuts in two, go through. */
const METHODS = ["set", "subarray", "fill"] as const;

/**
 * Runs an effect, and gives what says how many arrays of bytes still hold a secret after it. Every
 * array that is written with `set`, cut with `subarray` or wiped is looked at, whoever made it, and
 * so is what a `TextEncoder` gives: a copy that is left behind is found without knowing where.
 */
export const residue = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const seen = new Set<ArrayBufferLike>();
    const bytes = Object.getPrototypeOf(Uint8Array.prototype);
    const real = METHODS.map((method) => [method, bytes[method]] as const);
    const text = TextEncoder.prototype;
    // oxlint-disable-next-line typescript/unbound-method -- called on the encoder it is asked of
    const { encode } = text;
    const start = Effect.sync(() => {
      for (const [method, run] of real)
        bytes[method] = function (this: Uint8Array, ...args: ReadonlyArray<unknown>) {
          if (this.byteLength < 2 ** 16) seen.add(this.buffer);
          return run.apply(this, args);
        };
      text.encode = function (value) {
        const encoded = encode.call(this, value);
        seen.add(encoded.buffer);
        return encoded;
      };
    });
    const stop = Effect.sync(() => {
      for (const [method, run] of real) bytes[method] = run;
      text.encode = encode;
    });
    const value = yield* Effect.acquireUseRelease(
      start,
      () => effect,
      () => stop,
    );
    const left = (secret: Uint8Array) =>
      [...seen].filter((buffer) => Buffer.from(buffer as ArrayBuffer).includes(secret)).length;
    return { value, looked: seen.size, left };
  });
