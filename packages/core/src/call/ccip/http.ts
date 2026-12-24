/**
 * A request to a server someone else chose: the gateway an offchain lookup
 * names, or where an NFT keeps its metadata. It is bounded, and it carries
 * nothing but what is asked.
 */
import { Effect, Ref, Result, Stream } from "effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

/** How long a server has to answer, its body included. */
const TIMEOUT = "10 seconds";

/** How many bytes a lookup reads from servers, all their answers together: 10 MiB. */
const MAX_BYTES = 10 * 1024 * 1024;

/** How many requests a lookup makes, whatever it is told to ask. */
const MAX_REQUESTS = 256;

/** What a lookup may still ask of servers. */
interface Budget {
  readonly requests: Ref.Ref<number>;
  readonly bytes: Ref.Ref<number>;
}

/** What a lookup asks servers with: a client, what is left of its budget, and which servers. */
export interface Http {
  readonly client: HttpClient.HttpClient;
  readonly budget: Budget;
  /** The only hosts asked, when the program names some. */
  readonly hosts: ReadonlyArray<string> | undefined;
}

/** A client with the whole budget of one lookup, for any server, or for the `hosts` named. */
export const within = (
  client: HttpClient.HttpClient,
  hosts?: ReadonlyArray<string>,
): Effect.Effect<Http> =>
  Effect.map(
    Effect.all({ requests: Ref.make(MAX_REQUESTS), bytes: Ref.make(MAX_BYTES) }),
    (budget) => ({ client, budget, hosts }),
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
 * Why a URL is not asked, if it is not. Only `https` is, on a host of `hosts` when the program
 * names some. A gateway on the program's own machine is asked over `http` too, once it is named:
 * a contract alone cannot send a request there.
 */
const refused = (url: string, hosts: Http["hosts"]): string | undefined => {
  const parsed = Result.getOrUndefined(Result.try(() => new URL(url)));
  if (parsed === undefined) return "it is not an https URL";
  const { protocol, host, hostname } = parsed;
  const named = hosts?.some((each) => each.toLowerCase() === host);
  if (protocol !== "https:" && !(protocol === "http:" && named && LOOPBACK.test(hostname)))
    return "it is not an https URL";
  return named === false ? `${host} is not one of the hosts the program allows` : undefined;
};

/**
 * One request: a GET, or a POST of `body` as JSON. It fails with the reason,
 * as text, when the URL is not one to ask, when the lookup is out of requests
 * or of bytes, and when the server does not answer in time. An HTTP error
 * status is an answer.
 *
 * Nothing is added to the request. The trace headers that Effect's client
 * writes by default are turned off: they would tell the server about the
 * program, and a browser would refuse the request over them.
 */
export const send: (http: Http, url: string, body?: unknown) => Effect.Effect<Answer, string> =
  Effect.fnUntraced(
    function* ({ client, budget, hosts }, url, body) {
      const reason = refused(url, hosts);
      if (reason !== undefined) return yield* Effect.fail(reason);
      yield* spend(budget.requests, 1, `the lookup has made its ${MAX_REQUESTS} requests`);
      const request =
        body === undefined
          ? HttpClientRequest.get(url)
          : HttpClientRequest.bodyJsonUnsafe(HttpClientRequest.post(url), body);
      const response = yield* Effect.mapError(
        client.execute(request),
        () => "it cannot be reached",
      );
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
    },
    Effect.timeoutOrElse({
      duration: TIMEOUT,
      orElse: () => Effect.fail(`it did not answer within ${TIMEOUT}`),
    }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  );

/** A body read as JSON. What is not JSON reads as `undefined`. */
export const jsonOf = (body: string): unknown =>
  Result.getOrUndefined(Result.try(() => JSON.parse(body) as unknown));
