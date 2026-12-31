/**
 * The messages of Safe Apps: what a page in a frame and the Safe{Wallet} around it say to each
 * other, in the format of `@safe-global/safe-apps-sdk`.
 *
 * ```text
 * to the page around     { id, method, params, env: { sdkVersion } }
 * from it                { id, success: true, data }   or   { id, success: false, error: "a text" }
 *
 * the handshake
 *   not in a frame, or the browser names a page around that is not trusted   Outside, for good
 *   no site is trusted   the same: what is no URL of a site, such as "*", names none
 *   otherwise            getSafeInfo, to each origin that is trusted. Asked again after 100 ms,
 *                        then after twice as long each time, up to 5 s: a page that is loading
 *                        drops what it is sent
 *   an answer            "safe". Everything after it goes to that origin, and is taken from it alone
 *   none in `timeout`    Outside, in a browser that does not say who is around the page. The questions
 *                        go on: an answer that comes later makes it "safe"
 *                        Where the browser named a trusted site, there is no other one it could be:
 *                        Asking until it answers
 *
 * a request              waits for the handshake
 *   Outside              SafeAppError Outside
 *   no answer in time    SafeAppError NoAnswer: the page answers nothing to some questions
 *   success: false       SafeAppError Refused
 * ```
 *
 * A message is taken from the page around only, and from an origin that is trusted: any site can
 * put this one in a frame, and could name any Safe.
 */
import {
  Deferred,
  type Duration,
  Effect,
  Predicate,
  Random,
  Result,
  type Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import { growing } from "../../internal/growing.ts";
import { plainly } from "../../internal/quoted.ts";
import { SafeAppError } from "../../internal/safeAppError.ts";
import type { Frame } from "./frame.ts";
import type { Around, SafeApp } from "./service.ts";

/**
 * Who may be the page around, and how long one that the browser does not name has to say that it is
 * a Safe.
 */
export interface Options {
  readonly origins?: ReadonlyArray<string>;
  readonly timeout?: Duration.Input;
}

/**
 * The version of the SDK whose messages these are. The page around reads it: from 7.11.0 on, the
 * owners sign a message with no transaction.
 */
const SDK_VERSION = "9.1.0";

interface Answer {
  readonly id: string;
  readonly success: boolean;
  readonly data?: unknown;
  readonly error?: unknown;
}

// The page around also says things nobody asked for, such as its theme.
const isAnswer = (data: unknown): data is Answer =>
  Predicate.hasProperty(data, "id") &&
  Predicate.isString(data.id) &&
  Predicate.hasProperty(data, "success") &&
  Predicate.isBoolean(data.success);

/**
 * The origin of a site, as a browser writes it: with no path. None for what is no site, `"*"` first
 * of all: a message sent there is given to any page around.
 */
const originOf = (url: string): ReadonlyArray<string> =>
  Result.match(
    Result.try(() => new URL(url).origin),
    { onSuccess: (origin) => (origin === "null" ? [] : [origin]), onFailure: () => [] },
  );

const outside = (message: string) => new SafeAppError({ reason: { _tag: "Outside" }, message });

const nowhere = outside("The page is not open in Safe{Wallet}");

/** For a page that is in no Safe, whatever happens. */
const other: SafeApp["Service"] = {
  request: () => Effect.fail(nowhere),
  around: Effect.succeed({ _tag: "Outside" }),
  changes: Stream.make({ _tag: "Outside" }),
};

const refused = (method: string, { error }: Answer) => {
  const answer = Predicate.isString(error) ? error : undefined;
  return new SafeAppError({
    reason: { _tag: "Refused", ...(answer === undefined ? {} : { answer }) },
    message: `Safe{Wallet} refused ${method}: ${plainly(answer ?? "it does not say why")}`,
  });
};

/** Speaks to the page around, until the scope closes. */
export const make: (
  frame: Frame | undefined,
  options?: Options,
) => Effect.Effect<SafeApp["Service"], never, Scope.Scope> = Effect.fnUntraced(function* (
  frame,
  { origins = ["https://app.safe.global"], timeout = "2 seconds" } = {},
) {
  const trusted = origins
    .flatMap(originOf)
    .filter((origin) => frame?.parent === undefined || frame.parent === origin);
  if (frame === undefined || trusted.length === 0) return other;

  // --- questions and answers ----------------------------------------------------

  /** The origin of the page around, once it has answered. */
  let safe: string | undefined;
  /** Who waits for the answer of each question. */
  const waiting = new Map<string, (answer: Answer, origin: string) => void>();
  // Of this page only: an answer to the page before a reload has another id.
  const session = (yield* Random.nextIntBetween(0, 2 ** 48)).toString(36);
  let asked = 0;

  const hear = (message: { readonly origin: string; readonly data: unknown }) => {
    const { data, origin } = message;
    if (!(safe === undefined ? trusted.includes(origin) : safe === origin)) return;
    if (!isAnswer(data)) return;
    const resume = waiting.get(data.id);
    waiting.delete(data.id);
    resume?.(data, origin);
  };
  yield* Effect.acquireRelease(
    Effect.sync(() => frame.listen(hear)),
    (stop) => Effect.sync(stop),
  );

  /**
   * Posts a question, and gives its id. None when the browser cannot give its params to another
   * page.
   */
  const ask = (
    method: string,
    params: unknown,
    to: ReadonlyArray<string>,
    resume: (answer: Answer, origin: string) => void,
    id = `${session}-${asked++}`,
  ) => {
    waiting.set(id, resume);
    return Result.try(() => {
      for (const origin of to) {
        frame.post({ id, method, params, env: { sdkVersion: SDK_VERSION } }, origin);
      }
      return id;
    }).pipe(
      Result.getOrElse(() => {
        waiting.delete(id);
        return undefined;
      }),
    );
  };

  // --- the handshake --------------------------------------------------------------

  const state = yield* SubscriptionRef.make<Around>({ _tag: "Asking" });
  const found = yield* Deferred.make<string>();
  /** Done when a request no longer has to wait: a Safe answered, or it is late. */
  const known = yield* Deferred.make<void>();

  // One question, asked again under one id: an answer to any of them will do.
  const handshake = Effect.sync(() =>
    ask(
      "getSafeInfo",
      undefined,
      trusted,
      (answer, origin) => {
        if (answer.success) Deferred.doneUnsafe(found, Effect.succeed(origin));
      },
      `${session}-hello`,
    ),
  );
  yield* Effect.repeat(handshake, growing("100 millis", "5 seconds")).pipe(
    Effect.andThen(Effect.never),
    Effect.raceFirst(Deferred.await(found)),
    Effect.flatMap((origin) => {
      safe = origin;
      waiting.clear();
      return SubscriptionRef.set<Around>(state, { _tag: "Safe" });
    }),
    Effect.andThen(Deferred.succeed(known, undefined)),
    Effect.forkScoped({ startImmediately: true }),
  );
  // The browser named a site that is trusted: it is late, and it is no other.
  if (frame.parent === undefined) {
    yield* Effect.sleep(timeout).pipe(
      Effect.andThen(
        SubscriptionRef.update(state, (around): Around =>
          around._tag === "Asking" ? { _tag: "Outside" } : around,
        ),
      ),
      Effect.andThen(Deferred.succeed(known, undefined)),
      Effect.forkScoped,
    );
  }

  const inside = Effect.andThen(
    Deferred.await(known),
    Effect.suspend(() =>
      safe === undefined
        ? Effect.fail(outside("The page is in a frame that did not say in time that it is a Safe"))
        : Effect.succeed(safe),
    ),
  );

  // --- the service ------------------------------------------------------------------

  const question = (method: string, params: unknown, origin: string) =>
    Effect.callback<unknown, SafeAppError>((resume) => {
      const id = ask(method, params, [origin], (answer) =>
        resume(answer.success ? Effect.succeed(answer.data) : Effect.fail(refused(method, answer))),
      );
      if (id !== undefined) return Effect.sync(() => void waiting.delete(id));
      resume(
        Effect.fail(
          new SafeAppError({
            reason: { _tag: "Refused" },
            message: `The params of ${method} cannot be given to another page: they have to be plain data`,
          }),
        ),
      );
    });

  return {
    request: (method, params, options) =>
      Effect.flatMap(inside, (origin) =>
        Effect.timeoutOrElse(question(method, params, origin), {
          duration: options?.timeout ?? "10 seconds",
          orElse: () =>
            Effect.fail(
              new SafeAppError({
                reason: { _tag: "NoAnswer" },
                message: `Safe{Wallet} did not answer ${method} in time`,
              }),
            ),
        }),
      ),
    around: SubscriptionRef.get(state),
    changes: SubscriptionRef.changes(state),
  };
});
