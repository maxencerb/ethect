/**
 * One question to Safe's queue service, asked for as long as an answer may still come.
 *
 * ```text
 * 3xx                Refused, with the host it points to. It is not followed: that host would be given
 *                    the transaction, the note and the headers
 * 401, 403           Unauthorized
 * 404                NotFound
 * 429                it says in how many seconds it takes more: waited for when that is 30 or fewer,
 *                    three times. RateLimited with `retryAt` otherwise
 * other 4xx          Refused, with its words
 * 5xx, no answer     asked twice more, after 0.5 and 1 s. Then Unavailable
 * ```
 *
 * The retries of Effect's `HttpClient` do not serve here. A post whose answer was lost may have arrived,
 * and whoever posted it has to know, whatever is answered later: `onLost` is told each time.
 *
 * The API key goes to the service of Safe{Wallet} alone. It is in no failure, and neither is a header, a
 * secret URL, or a user and a password in a URL: `fetch` refuses those, and they are a header. No trace
 * header is added: it would tell the service about the program, and a browser refuses a request that has
 * one.
 */
import { DateTime, Duration, Effect, Option, Predicate, Record, Redacted, Schedule } from "effect";
import type { CodecError } from "../../../errors/CodecError.ts";
import { type Ask, requestOf, type Sent } from "../../../internal/client.ts";
import { plainly } from "../../../internal/quoted.ts";
import { SafeQueueError } from "../../../internal/safeError.ts";
import { throughout, without, withoutCarried } from "../../../transport/cleaning.ts";
import { asked, attributesOf, named, reveal, wrongWith } from "../../../transport/url.ts";
import type { AtOptions } from "../../SafeQueue.ts";

/** How long one request has, its body included. */
const TIMEOUT = "15 seconds";

/** The longest wait the service can ask for that is made here, in seconds. */
const PATIENCE = 30;

/** What the service answered, whatever its status. */
export interface Answer {
  readonly status: number;
  readonly body: unknown;
  /** Where it leads, when it redirects, and empty when nobody says where. */
  readonly elsewhere: string | undefined;
  /** In how many seconds it takes more requests, when it says so. */
  readonly reset: number | undefined;
  /** Makes what writes its texts without what is secret in the request it answers. */
  readonly hiding: () => (text: string) => string;
}

/**
 * The most a failure says of a text that is not the service's own, and of what it says of the
 * fields.
 */
const WORDS = 200;
const DETAILS = 1000;

const SILENT = "it does not say why";

const cut = (text: string, most: number) =>
  plainly(text.length > most ? `${text.slice(0, most)}…` : text);

/**
 * What the service says went wrong: a text, or one per field. A proxy before it answers with a
 * page. What is secret is taken out before the text is cut: a part of a key is not found any more.
 */
const wordsOf = ({ body, hiding }: Answer): string => {
  const hide = hiding();
  const said = ["detail", "error_msg"].flatMap((name) =>
    Predicate.hasProperty(body, name) && body[name] ? [body[name]] : [],
  );
  const [detail = body] = said;
  if (detail === undefined || detail === null || detail === "") return SILENT;
  if (!Predicate.isString(detail)) return cut(hide(JSON.stringify(detail)), DETAILS);
  if (/^\s*</.test(detail)) return "a page of HTML";
  return cut(hide(detail), said.length > 0 ? DETAILS : WORDS);
};

/**
 * Where a service is, and the header of a user in its URL. An address with no host means something in
 * a page alone, where it is one of the site.
 */
const placeOf = (given: Service["url"]) => {
  if (wrongWith(given) !== undefined) return undefined;
  const { authorization, url } = asked(given);
  const { href } = new URL(url, globalThis.location?.href);
  return { base: href.replace(/\/+$/, ""), authorization };
};

const parsed = Option.liftThrowable((text: string) => JSON.parse(text) as unknown);

/** Whether it has too many requests, and takes more in a time that can be waited for here. */
const takesMoreSoon = ({ reset, status }: Answer): boolean =>
  status === 429 && reset !== undefined && reset <= PATIENCE;

/** Its count starts again at a whole second: a little after is safer. */
const onceItTakesMore = Schedule.forever.pipe(
  Schedule.setInputType<Answer>(),
  Schedule.modifyDelay(({ input: { reset = 0 } }) =>
    Effect.succeed(Duration.millis(reset * 1000 + 250)),
  ),
);

/** A request to the service: a post when it has a body. */
interface Requested {
  readonly at: string;
  readonly body?: unknown;
}

/** A service: where it is, what each request has, and the app that asks. */
export interface Service extends AtOptions {
  readonly url: string | Redacted.Redacted<string>;
  /** Set for the service of Safe{Wallet} alone. */
  readonly hosted?: { readonly apiKey: Redacted.Redacted<string> | undefined };
}

/** What asks the service, whichever it is. */
export const asking = (
  spanned: (attributes: Record<string, string | number>) => Ask,
  { headers, hosted, url }: Service,
) => {
  const place = placeOf(url);
  const key = hosted?.apiKey;
  const ask = spanned(attributesOf(url));
  /** What every request is made of: a post has a body, and nothing else has. */
  const requested = ({ at, body }: Requested) =>
    requestOf(
      `${path}${at}`,
      {
        ...(place?.authorization !== undefined && { authorization: place.authorization }),
        ...(key !== undefined && { authorization: `Bearer ${Redacted.value(key)}` }),
        ...Record.mapEntries(headers ?? {}, (value, name) => [name.toLowerCase(), reveal(value)]),
      },
      body === undefined ? undefined : JSON.stringify(body),
    );
  /** Hides what is secret in every request, and what the client of the program added to `sent`. */
  const hiding = (sent?: Sent) => {
    const secrets = sent?.secrets?.();
    // the URL of the service of Safe{Wallet} is everybody's
    return hosted === undefined
      ? without(url, { ...headers, ...secrets })
      : withoutCarried(url, { ...secrets, ...(key !== undefined && { Authorization: key }) });
  };

  const path = `${place?.base}/api/v1/multisig-transactions`;

  const failed = (
    reason: SafeQueueError["reason"],
    message: string,
    more: { readonly cause?: CodecError } = {},
  ) => new SafeQueueError({ reason, message: hiding()(message), ...more });

  /**
   * One request. `onLost` is told that no answer came, or one that says nothing of what was done:
   * also when the client of the program sent it twice by itself, and gives the last answer alone.
   */
  const once = (request: Requested, onLost: () => void) =>
    Effect.suspend(() => {
      const sent: Sent = { times: 0 };
      return Effect.map(
        ask(requested(request), undefined, sent),
        ({ elsewhere, headers, status, text }): Answer => {
          if (sent.times > 1) onLost();
          const reset = Number(headers["x-ratelimit-reset"] ?? Number.NaN);
          return {
            status,
            body: Option.getOrElse(parsed(text), () => text),
            elsewhere,
            reset: Number.isFinite(reset) && reset >= 0 ? reset : undefined,
            hiding: () => hiding(sent),
          };
        },
      );
    }).pipe(
      Effect.timeout(TIMEOUT),
      Effect.mapError(() =>
        failed(
          { _tag: "Unavailable" },
          "The queue service of the Safe cannot be reached, or did not answer",
        ),
      ),
      Effect.flatMap((answer) =>
        answer.status >= 500
          ? Effect.fail(
              failed(
                { _tag: "Unavailable" },
                `The queue service of the Safe answered with HTTP status ${answer.status}: ${wordsOf(answer)}`,
              ),
            )
          : Effect.succeed(answer),
      ),
      Effect.tapError(() => Effect.sync(onLost)),
      Effect.retry(Schedule.upTo(Schedule.exponential("500 millis"), { times: 2 })),
    );

  const refusedBy = Effect.fnUntraced(function* (
    answer: Answer,
  ): Effect.fn.Return<Answer, SafeQueueError> {
    const { elsewhere, reset, status } = answer;
    const answered = `The queue service of the Safe answered with HTTP status ${status}`;
    if (elsewhere !== undefined) {
      return yield* failed(
        { _tag: "Refused" },
        `The queue service of the Safe redirects${status === 0 ? "" : ` with HTTP status ${status}`}${elsewhere && ` to ${answer.hiding()(elsewhere)}`}: it is at another address than the one it was asked at, and nothing is sent there`,
      );
    }
    if (status < 300 || status === 409) return answer;
    const said = wordsOf(answer);
    switch (status) {
      case 401:
      case 403:
        return yield* failed(
          { _tag: "Unauthorized" },
          hosted === undefined
            ? `${answered}, which asks for a header it was not given, or refuses the one it was: ${said}`
            : key === undefined
              ? `The queue service of the Safe wants an API key: ${said}`
              : `The queue service of the Safe refuses this API key: ${said}`,
        );
      case 404:
        return yield* failed({ _tag: "NotFound" }, `${answered}: ${said}`);
      case 429: {
        const now = yield* DateTime.now;
        const why = said === SILENT || said === "{}" ? "" : `: ${said}`;
        const hint =
          hosted !== undefined && key === undefined
            ? ". With an API key, the limits are higher"
            : "";
        return yield* failed(
          {
            _tag: "RateLimited",
            ...(reset !== undefined && { retryAt: DateTime.add(now, { seconds: reset }) }),
          },
          `The queue service of the Safe had too many requests${why}${hint}`,
        );
      }
      default:
        return yield* failed({ _tag: "Refused" }, `${answered}: ${said}`);
    }
  });

  // a path is one of the site. Of anything else nobody knows what is in it
  const where = Redacted.isRedacted(url) || !String(url).startsWith("/") ? named(url) : url;
  const answered = (request: Requested, onLost: () => void) =>
    place === undefined
      ? Effect.fail(
          // it was asked nothing, and there is nothing to hide
          new SafeQueueError({
            reason: { _tag: "Refused" },
            message: `The address of the queue service is ${where}: it has to be https://…, or in a page a path of its site, /…`,
          }),
        )
      : once(request, onLost).pipe(
          Effect.repeat({ while: takesMoreSoon, times: 3, schedule: onceItTakesMore }),
          Effect.flatMap(refusedBy),
        );
  return {
    failed,
    /** What the service answered, without what is secret in any text of it. */
    clean: ({ body, hiding }: Answer) => throughout(hiding())(body),
    get: (at: string) => answered({ at }, () => undefined),
    post: (at: string, body: unknown, onLost: () => void = () => undefined) =>
      answered({ at, body }, onLost),
  };
};
