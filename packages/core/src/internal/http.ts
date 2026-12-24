/**
 * A request to a server someone else chose: the gateway an offchain lookup
 * names, or where an NFT keeps its metadata. It is bounded, and it carries
 * nothing but what is asked.
 */
import { Clock, Effect, Ref, Result, Stream } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

/** How long a server has to answer, its body included, in seconds. */
const TIMEOUT = 10;

/** How long a lookup may take, from the first server it asks, in seconds. */
const MAX_TIME = 30;

/** How many bytes a lookup reads from servers, all their answers together: 10 MiB. */
const MAX_BYTES = 10 * 1024 * 1024;

/** How many requests a lookup makes, whatever it is told to ask. */
const MAX_REQUESTS = 256;

/** What `fetch` says of a server that is down, and of one that redirects, is the same failure. */
const UNREACHED = "it cannot be reached, or it answered with a redirect";

/** What a lookup may still ask of servers. */
interface Budget {
  readonly requests: Ref.Ref<number>;
  readonly bytes: Ref.Ref<number>;
  /** When its time is over, in milliseconds. Unset until the first server is asked. */
  readonly end: Ref.Ref<number | undefined>;
}

/** What the lookups of a layer ask servers with: a client, and which servers. */
export interface Servers {
  readonly client: HttpClient.HttpClient;
  /** The only hosts asked, when the program names some. */
  readonly hosts: ReadonlyArray<string> | undefined;
}

/** What one lookup asks servers with: also what is left of its budget. */
export interface Http extends Servers {
  readonly budget: Budget;
}

/** The servers of a layer, with the whole budget of one lookup. */
export const within = (servers: Servers): Effect.Effect<Http> =>
  Effect.map(
    Effect.all({
      requests: Ref.make(MAX_REQUESTS),
      bytes: Ref.make(MAX_BYTES),
      end: Ref.make<number | undefined>(undefined),
    }),
    (budget) => ({ ...servers, budget }),
  );

/** Takes `amount` from what is left, or fails with `reason` when there is not that much. */
const spend = (
  left: Ref.Ref<number>,
  amount: number,
  reason: string,
): Effect.Effect<void, string> =>
  Effect.flatMap(
    Ref.modify(left, (now) => [now >= amount, now - amount]),
    (enough) => (enough ? Effect.void : Effect.fail(reason)),
  );

/** The milliseconds a lookup has left. The first time it is asked starts its time. */
const timeLeft = ({ end }: Budget): Effect.Effect<number> =>
  Effect.flatMap(Clock.currentTimeMillis, (now) =>
    Effect.map(
      Ref.updateAndGet(end, (set) => set ?? now + MAX_TIME * 1_000),
      (set) => set! - now,
    ),
  );

/** What a server answered. */
interface Answer {
  readonly status: number;
  /** Whether it says its body is JSON. */
  readonly json: boolean;
  readonly body: string;
}

/** The machine the program runs on, as a URL names it. */
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/**
 * A name with a dot, as DNS has them, and no address: the last part of an IPv4 is a number, an
 * IPv6 has no dot. The parser of URLs has already written `0x7f.1` as `127.0.0.1`.
 */
const DOMAIN = /[^.]\.[^.]*[^.\d][^.]*\.?$/;

/**
 * Why a URL is not asked, if it is not. Only `https` is, on a host of `hosts` when the program
 * names some, else on one with a domain name: a contract alone sends no request to an address,
 * nor to a name of the network the program is in. What the name resolves to is not checked.
 * A gateway on the program's own machine is asked over `http` too, once it is named.
 */
const refused = (url: string, hosts: Servers["hosts"]): string | undefined => {
  const parsed = Result.getOrUndefined(Result.try(() => new URL(url)));
  if (parsed === undefined) return "it is not an https URL";
  const { protocol, host, hostname } = parsed;
  const named = hosts?.some((each) => each.toLowerCase() === host);
  if (protocol !== "https:" && !(protocol === "http:" && named && LOOPBACK.test(hostname)))
    return "it is not an https URL";
  if (named === false) return `${host} is not one of the hosts the program allows`;
  return named || DOMAIN.test(hostname)
    ? undefined
    : `${host} is not a domain name, and is asked only when the program names it in its hosts`;
};

/** The request itself, and its answer read to the end. */
const exchange = Effect.fnUntraced(function* (
  { client, budget }: Http,
  url: string,
  body: unknown,
): Effect.fn.Return<Answer, string> {
  const request =
    body === undefined
      ? HttpClientRequest.get(url)
      : HttpClientRequest.bodyJsonUnsafe(HttpClientRequest.post(url), body);
  const response = yield* Effect.mapError(client.execute(request), () => UNREACHED);
  const text = yield* response.stream.pipe(
    Stream.mapError(() => "its answer cannot be read"),
    Stream.tap((chunk) =>
      spend(budget.bytes, chunk.length, "the lookup has read its 10 MiB of answers"),
    ),
    Stream.decodeText(),
    Stream.mkString,
  );
  const type = response.headers["content-type"] ?? "";
  return { status: response.status, json: type.startsWith("application/json"), body: text };
});

/**
 * One request: a GET, or a POST of `body` as JSON. It fails with the reason,
 * as text, when the URL is not one to ask, when the lookup is out of requests,
 * of bytes or of time, and when the server does not answer in time. An HTTP
 * error status is an answer.
 *
 * Nothing is added to the request. The trace headers that Effect's client
 * writes by default are turned off: they would tell the server about the
 * program, and a browser would refuse the request over them. No cookie goes
 * with it: a contract could name the origin of the page. A redirect is a
 * failure, since it leads to a host that was not checked, unless `redirect`
 * says to follow it.
 */
export const send: (
  http: Http,
  url: string,
  options?: { readonly body?: unknown; readonly redirect?: "follow" },
) => Effect.Effect<Answer, string> = Effect.fnUntraced(function* (http, url, options) {
  const { body, redirect = "error" } = options ?? {};
  const reason = refused(url, http.hosts);
  if (reason !== undefined) return yield* Effect.fail(reason);
  const over = `the lookup has taken its ${MAX_TIME} seconds`;
  const left = yield* timeLeft(http.budget);
  if (left <= 0) return yield* Effect.fail(over);
  yield* spend(http.budget.requests, 1, `the lookup has made its ${MAX_REQUESTS} requests`);
  const own = TIMEOUT * 1_000;
  return yield* exchange(http, url, body).pipe(
    Effect.timeoutOrElse({
      duration: Math.min(own, left),
      orElse: () => Effect.fail(left < own ? over : `it did not answer within ${TIMEOUT} seconds`),
    }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.provideService(FetchHttpClient.RequestInit, { credentials: "omit", redirect }),
  );
});

/** A body read as JSON. What is not JSON reads as `undefined`. */
export const jsonOf = (body: string): unknown =>
  Result.getOrUndefined(Result.try(() => JSON.parse(body) as unknown));
