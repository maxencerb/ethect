/**
 * A request to a server someone else chose: the gateway an offchain lookup
 * names, or where an NFT keeps its metadata. It is bounded, and it carries
 * nothing but what is asked.
 */
import { Clock, Context, Deferred, Effect, Ref, Result, Semaphore } from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Host from "effect/net/Host";
import { attributesOf } from "../transport/url.ts";
import { type Ask, askingInSpan, requestOf, type Told } from "./client.ts";
import * as Now from "./now.ts";
import { type Allowance, textWithin } from "./within.ts";

/** How long a server has to answer, its body included, in seconds. */
const TIMEOUT = 10;

/** How long a lookup may take, from the first server it asks, in seconds. */
const MAX_TIME = 30;

const OVER = `the lookup has taken its ${MAX_TIME} seconds`;

/** How many bytes a lookup sends to servers and reads from them, all of them together: 10 MiB. */
const MAX_BYTES = 10 * 1024 * 1024;

const SPENT = "the lookup has sent and read its 10 MiB";

/** The longest URL that is asked. Servers take 8 to 32 kB, and refuse one that is longer. */
export const MAX_URL = 64 * 1024;

export const TOO_LONG = "its URL is longer than 64 kB";

/** How many requests a lookup makes, whatever it is told to ask. */
const MAX_REQUESTS = 256;

/** How many redirects are followed, one after the other. */
const MAX_REDIRECTS = 5;

/** How many requests a layer has on their way, those of all its lookups together. */
const MAX_AT_ONCE = 16;

/** How many of them are of one lookup: the others do not wait for servers that never answer. */
const MAX_OF_ONE = 4;

/** What a lookup may still ask of servers. */
interface Budget {
  readonly requests: Ref.Ref<number>;
  /** How many bytes it may still send and read. */
  readonly bytes: Allowance;
  /** When its time is over, in milliseconds: set as its first request leaves. */
  readonly end: Deferred.Deferred<number>;
}

/** Asks a server, in a span that says what is given of it. */
type Asking = (attributes: Record<string, string | number>) => Ask;

type InPlace = <A, E>(work: Effect.Effect<A, E>) => Effect.Effect<A, E>;

/**
 * The places of a layer. Nothing holds one for longer than a server has to answer, unless it was cut:
 * a server that runs each request apart, as Cloudflare Workers do, stops what a request asked once it
 * is over, its timers included. Its place is then given to who waits.
 */
const places = (): InPlace => {
  const semaphore = Semaphore.makeUnsafe(MAX_AT_ONCE);
  const held = new Set<{ readonly since: number }>();
  /** How many were cut, and never gave their place back. */
  let cut = 0;
  const resized = (by: number) => Effect.suspend(() => semaphore.resize(MAX_AT_ONCE + (cut += by)));
  const freed = Effect.flatMap(Now.now, (now) =>
    Effect.suspend(() => {
      const late = [...held].filter(({ since }) => now - since > TIMEOUT * 1_000);
      for (const each of late) held.delete(each);
      return late.length === 0 ? Effect.void : resized(late.length);
    }),
  );
  const looking = Effect.forever(Effect.andThen(freed, Effect.sleep("1 second")));
  return (work) => {
    const placed = Effect.flatMap(Now.now, (since) => {
      const mine = { since };
      held.add(mine);
      // one that was only late takes back the place that was given for it
      return Effect.ensuring(
        work,
        Effect.suspend(() => (held.delete(mine) ? Effect.void : resized(-1))),
      );
    });
    return Effect.raceFirst(semaphore.withPermit(placed), looking);
  };
};

/** What the lookups of a layer ask servers with. */
export interface Servers {
  readonly ask: Asking;
  /** The same, where `fetch` follows a redirect by itself: only for a page, which cannot. */
  readonly following: Asking;
  /** Does this once it has a place, which it holds while it is on its way. */
  readonly inPlace: InPlace;
  /** The only hosts asked, when the program names some. */
  readonly hosts: ReadonlyArray<string> | undefined;
}

/** What one lookup asks servers with: also what is left of its budget. */
export interface Http extends Servers {
  readonly budget: Budget;
}

/**
 * `fetch` sends no cookie, whatever the program says, no header it has for its own servers, and no
 * address of the page that asks: a stranger named this one.
 */
const bare =
  (redirect: "manual" | "follow"): Told =>
  (given) => ({
    ...given,
    headers: {},
    credentials: "omit",
    referrer: "",
    referrerPolicy: "no-referrer",
    redirect,
  });

/** The servers of a layer: any, or the `hosts` named. They are asked with the client in context. */
export const servers = (
  hosts: ReadonlyArray<string> | undefined,
): Effect.Effect<Servers, never, HttpClient.HttpClient> =>
  Effect.map(
    Effect.all({
      inPlace: Effect.sync(places),
      ask: askingInSpan(bare("manual")),
      following: askingInSpan(bare("follow")),
    }),
    (servers) => ({ ...servers, hosts }),
  );

/** The hosts of the layer that reads through this one, when it names some. */
const Above = Context.Reference<Servers["hosts"]>("@ethect/core/internal/http/Above", {
  defaultValue: () => undefined,
});

/** The hosts that both name. Who names none asks any. */
const both = (hosts: Servers["hosts"], others: Servers["hosts"]): Servers["hosts"] => {
  if (hosts === undefined || others === undefined) return hosts ?? others;
  const named = others.map((host) => host.toLowerCase());
  return hosts.filter((host) => named.includes(host.toLowerCase()));
};

/**
 * Reads for a layer that names its hosts. They hold for the reader it reads through too, which may
 * follow lookups before this layer sees them: a `Call.ccipRead` below `Ens.layer`.
 */
export const only =
  (hosts: Servers["hosts"]) =>
  <A, E, R>(reads: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    hosts === undefined
      ? reads
      : Effect.flatMap(Above, (above) => Effect.provideService(reads, Above, both(hosts, above)));

/** The servers of a layer, with the whole budget of one lookup, and its own places. */
export const within = (servers: Servers): Effect.Effect<Http> =>
  Effect.map(
    Effect.all({
      above: Above,
      requests: Ref.make(MAX_REQUESTS),
      end: Deferred.make<number>(),
      places: Semaphore.make(MAX_OF_ONE),
    }),
    ({ above, end, places, requests }) => ({
      ...servers,
      hosts: both(servers.hosts, above),
      // its own first: what waits for one of these is not before the other lookups
      inPlace: (work) => places.withPermit(servers.inPlace(work)),
      budget: { requests, end, bytes: { left: MAX_BYTES } },
    }),
  );

/** Takes one of the requests that are left, or fails when there is none. */
const spend = (left: Ref.Ref<number>): Effect.Effect<void, string> =>
  Effect.flatMap(
    Ref.modify(left, (now) => [now >= 1, now - 1]),
    (enough) =>
      enough ? Effect.void : Effect.fail(`the lookup has made its ${MAX_REQUESTS} requests`),
  );

/** Takes bytes of those that are left, or fails when there are not as many. */
const weigh = (bytes: Budget["bytes"], length: number): Effect.Effect<void, string> =>
  Effect.suspend(() => ((bytes.left -= length) < 0 ? Effect.fail(SPENT) : Effect.void));

/** Starts the time of a lookup, unless it has started, and gives the milliseconds it has left. */
const started = ({ end }: Budget): Effect.Effect<number> =>
  Effect.flatMap(Clock.currentTimeMillis, (now) =>
    Deferred.succeed(end, now + MAX_TIME * 1_000).pipe(
      Effect.andThen(Deferred.await(end)),
      Effect.map((at) => at - now),
    ),
  );

/** Fails when the time of a lookup is over, once it has started. */
const over = ({ end }: Budget): Effect.Effect<never, string> =>
  Effect.flatMap(Deferred.await(end), (at) =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      Effect.andThen(Effect.sleep(Math.max(0, at - now)), Effect.fail(OVER)),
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

/** A name with a dot in it, as DNS has them, and no address: `localhost` and `intranet` are none. */
const isDomain = (hostname: string): boolean =>
  Host.isDomainName(hostname) && Host.toRelative(hostname).includes(".");

/**
 * The end of a name that no public DNS has: reserved for the machine or for its network
 * (RFC 6761, 6762 and 8375, and `internal` by ICANN), or taken by private networks for so long that
 * ICANN gives it to nobody. `localhost` alone has no dot, and is no domain for {@link isDomain}.
 */
const PRIVATE =
  /\.(?:localhost|localdomain|local|internal|intranet|private|corp|home|lan|arpa)\.?$/;

/**
 * Why a URL is not asked, if it is not. Only `https` is, on a host of `hosts` when the program
 * names some, else on one with a public domain name: a contract alone sends no request to an
 * address, nor to a name that is one of a private network. What the name resolves to is not
 * checked. A gateway on the program's own machine is asked over `http` too, once it is named.
 *
 * One with a user in it is asked by nobody: `fetch` refuses it, and another client would sign in to
 * the server as whoever the contract says.
 */
const refused = (url: string, hosts: Servers["hosts"]): string | undefined => {
  if (url.length > MAX_URL) return TOO_LONG;
  const parsed = Result.getOrUndefined(Result.try(() => new URL(url)));
  if (parsed === undefined) return "it is not an https URL";
  const { protocol, host, hostname, password, username } = parsed;
  const named = hosts?.some((each) => each.toLowerCase() === host);
  if (protocol !== "https:" && !(protocol === "http:" && named && LOOPBACK.test(hostname)))
    return "it is not an https URL";
  if (username !== "" || password !== "") return "it holds a user or a password";
  if (named === false) return `${host} is not one of the hosts the program allows`;
  if (named) return undefined;
  const what = !isDomain(hostname)
    ? "not a domain name"
    : PRIVATE.test(hostname)
      ? "a name of a private network"
      : undefined;
  return what && `${host} is ${what}, and is asked only when the program names it in its hosts`;
};

/** Takes a request for a URL, or fails with why it is not asked. */
const allowed = ({ budget, hosts }: Http, url: string): Effect.Effect<void, string> => {
  const reason = refused(url, hosts);
  return reason === undefined
    ? Effect.andThen(spend(budget.requests), weigh(budget.bytes, url.length))
    : Effect.fail(reason);
};

/**
 * The request itself, and its answer read to the end. At most `redirects` are followed, each with
 * a GET, to a URL that is checked as the first one was.
 */
const exchange = (
  http: Http,
  url: string,
  body: string | undefined,
  redirects: number,
  ask = http.ask,
): Effect.Effect<Answer, string> =>
  ask(attributesOf(url))(requestOf(url, {}, body), (response) =>
    textWithin(response, http.budget.bytes).pipe(
      Effect.mapError(() => "its answer cannot be read"),
      Effect.flatMap((text) => (text === undefined ? Effect.fail(SPENT) : Effect.succeed(text))),
    ),
  ).pipe(
    Effect.mapError((why) => (typeof why === "string" ? why : "it cannot be reached")),
    Effect.flatMap(({ elsewhere, headers, status, text }) => {
      if (elsewhere === undefined) {
        const json = (headers["content-type"] ?? "").startsWith("application/json");
        return Effect.succeed({ status, json, body: text });
      }
      // A page is not told where it leads: the browser follows it, and reaches what any page does.
      // No server makes this up: `fetch` takes no answer with the status 0.
      if (redirects > 0 && status === 0) {
        return Effect.andThen(
          spend(http.budget.requests),
          exchange(http, url, undefined, 0, http.following),
        );
      }
      if (redirects > 0 && elsewhere !== "") {
        const to = new URL(headers["location"]!, url).href;
        return Effect.andThen(allowed(http, to), exchange(http, to, undefined, redirects - 1));
      }
      return Effect.fail(
        `it redirects${elsewhere === "" ? "" : ` to ${elsewhere}`}, and is not followed`,
      );
    }),
  );

/**
 * One request: a GET, or a POST of `body` as JSON. It fails with the reason,
 * as text, when the URL is not one to ask, when the lookup is out of requests,
 * of bytes or of time, and when the server does not answer in time. An HTTP
 * error status is an answer.
 *
 * It waits for one of the four places of its lookup, then for one of the
 * sixteen of its layer. The time of a lookup starts when its first request
 * leaves, not while that one waits: a lookup is not late for those before it.
 * From then on, waiting is of its time.
 *
 * Nothing is added to the request. A trace header would tell the server about
 * the program, and a browser would refuse the request over it. No cookie goes
 * with it: a contract could name the origin of the page. A redirect is a
 * failure, unless `redirect` says to follow it: up to five then, each to a URL
 * that is checked too, all in the time of one request.
 */
export const send: (
  http: Http,
  url: string,
  options?: { readonly body?: unknown; readonly redirect?: "follow" },
) => Effect.Effect<Answer, string> = Effect.fnUntraced(function* (http, url, options) {
  const { redirect } = options ?? {};
  yield* allowed(http, url);
  const body = options?.body === undefined ? undefined : JSON.stringify(options.body);
  yield* weigh(http.budget.bytes, body?.length ?? 0);
  const asked = exchange(http, url, body, redirect === "follow" ? MAX_REDIRECTS : 0).pipe(
    Effect.timeoutOrElse({
      duration: TIMEOUT * 1_000,
      orElse: () => Effect.fail(`it did not answer within ${TIMEOUT} seconds`),
    }),
  );
  const placed = http.inPlace(
    Effect.flatMap(started(http.budget), (left) => (left > 0 ? asked : Effect.fail(OVER))),
  );
  return yield* Effect.raceFirst(placed, over(http.budget));
});

/** A body read as JSON. What is not JSON reads as `undefined`. */
export const jsonOf = (body: string): unknown =>
  Result.getOrUndefined(Result.try(() => JSON.parse(body) as unknown));
