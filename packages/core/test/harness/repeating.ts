/**
 * Servers that repeat all they were sent, as a debug page, a proxy and a careless node do, and a
 * recorder of every way a program writes what became of it.
 */
import { inspect } from "node:util";
import { Cause, Effect, Exit, Logger, Metric, References, Schema, Tracer } from "effect";
import * as MockFetch from "./mockFetch.ts";
import * as MockHttp from "./mockHttp.ts";

// --- what comes out ---------------------------------------------------------------------------

// everything a value holds, however deep, and whether or not it is enumerable
const inspected = (value: unknown) =>
  inspect(value, { depth: Infinity, showHidden: true, getters: true });

const forms: Readonly<Record<string, (value: any) => string>> = {
  "a text": String,
  "its message": (value) => String(value?.message),
  "its stack": (value) => String(value?.stack),
  inspected,
  "as JSON": (value) =>
    JSON.stringify(value, (_, one) => (typeof one === "bigint" ? `${one}` : one)) ?? "",
  "a clone, as a worker is sent": (value) => inspected(structuredClone(value)),
};

/** All that came out of an effect: where, and the text. */
export type Seen = ReadonlyArray<readonly [where: string, text: string]>;

/**
 * Runs an effect as a program that logs at every level, traces, measures, and logs how it ended.
 * `schema` is the one its failures are sent with.
 */
export const everything = <A, E, R>(effect: Effect.Effect<A, E, R>, schema?: Schema.Top) =>
  Effect.gen(function* () {
    const seen: Array<readonly [string, string]> = [];
    const see = (where: string, value: unknown) => {
      for (const [form, write] of Object.entries(forms)) {
        try {
          seen.push([`${where}, ${form}`, write(value)]);
        } catch {
          // it cannot be written so: nothing comes out
        }
      }
    };
    const spans: Array<Tracer.Span> = [];
    const line = (format: Logger.Logger<unknown, string>) =>
      Logger.map(format, (text) => void seen.push(["a line of the log", text]));
    const loggers = [
      line(Logger.formatJson),
      line(Logger.formatLogFmt),
      Logger.make(({ cause, fiber, message }) => {
        see("a log", message);
        see("the cause of a log", cause);
        see("the annotations of a log", fiber.getRef(References.CurrentLogAnnotations));
      }),
    ];
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);
        return span;
      },
    });
    const exit = yield* effect.pipe(
      Effect.tapCause((cause) => Effect.logError("The call failed", cause)),
      Effect.withSpan("the program"),
      Effect.exit,
      Effect.provide(Logger.layer(loggers)),
      Effect.provideService(References.MinimumLogLevel, "Trace"),
      Effect.provideService(Tracer.Tracer, tracer),
    );
    see("how it ended", exit);
    for (const reason of Exit.isFailure(exit) ? exit.cause.reasons : []) {
      const failure = reason._tag === "Fail" ? reason.error : reason;
      see("the failure", failure);
      if (schema === undefined || reason._tag !== "Fail") continue;
      const sent = Schema.encodeUnknownExit(schema as Schema.Codec<unknown>)(failure);
      if (Exit.isSuccess(sent)) see("the failure, sent", sent.value);
    }
    if (Exit.isFailure(exit)) seen.push(["the failure, pretty", Cause.pretty(exit.cause)]);
    for (const span of spans) see(`the span ${span.name}`, span);
    see("the metrics", yield* Metric.snapshot);
    return { exit, seen, spans };
  });

// --- what goes in -----------------------------------------------------------------------------

const decoded = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** What a server says of a request: its URL and its headers, each a text of its own. */
export type Saying = (
  url: string,
  headers: Readonly<Record<string, string>>,
) => ReadonlyArray<string>;

const ofHeaders = (headers: Readonly<Record<string, string>>) =>
  Object.entries(headers).flatMap(([name, value]) => {
    const [, basic] = /^Basic (.+)$/.exec(value) ?? [];
    const user = basic === undefined ? "" : Buffer.from(basic, "base64").toString();
    const pairs = value.split("; ").flatMap((pair) => [pair, pair.replace(/^\w+=/, "")]);
    return [`${name}: ${value}`, value, ...value.split(" "), ...pairs, user, ...user.split(":")];
  });

/** A text as a server writes it: as it is, decoded, encoded, and in JSON as PHP writes one. */
const spelled = (texts: ReadonlyArray<string>) => [
  ...new Set(
    texts
      .flatMap((text) => [text, decoded(text)])
      .flatMap((text) => [text, encodeURIComponent(text), text.replaceAll("/", "\\/")]),
  ),
];

/** The URL, each part of it said alone, and the headers. */
export const each: Saying = (url, headers) => {
  const { host, hostname, href, pathname, search, searchParams } = new URL(url);
  const pairs = search.slice(1).split("&");
  return spelled([
    href,
    host,
    hostname,
    pathname,
    pathname + search,
    search,
    ...hostname.split("."),
    ...pathname.split("/"),
    ...pairs,
    ...pairs.map((pair) => pair.replace(/^\w+=/, "")),
    ...searchParams.values(),
    ...ofHeaders(headers),
  ]);
};

/** The URL, whole or from its path on, and the headers. */
export const whole: Saying = (url, headers) => {
  const { href, pathname, search } = new URL(url);
  const written = [href, pathname + search, `Cannot POST ${pathname}`];
  return [
    ...written,
    ...written.map((text) => text.replaceAll("/", "\\/")),
    ...spelled(ofHeaders(headers)),
  ];
};

// --- the servers ------------------------------------------------------------------------------

type Answer = (body: any, said: ReadonlyArray<string>, url: string) => Response;

const inJson = (said: ReadonlyArray<string>) => ({
  detail: said,
  under: Object.fromEntries(said.map((text, index) => [text, { [index]: text }])),
});

const statuses = [400, 401, 404, 429, 500].flatMap((status): Array<[string, Answer]> => [
  [`a page with status ${status}`, (_, said) => new Response(said.join(" | "), { status })],
  [`JSON with status ${status}`, (_, said) => MockHttp.json(inJson(said), status)],
]);

const isHex = (text: string) => /^0x[\da-f]+$/.test(text);

/** A JSON-RPC answer to a request, or to each of a batch. */
const rpc =
  (answer: (request: any, said: ReadonlyArray<string>) => unknown): Answer =>
  (body, said) =>
    MockHttp.json(
      Array.isArray(body) ? body.map((one) => answer(one, said)) : answer(body ?? {}, said),
    );

const answers: ReadonlyArray<readonly [string, Answer]> = [
  ...statuses,
  ["a page of HTML", (_, said) => new Response(`<p>${said.join("</p><p>")}</p>`)],
  ["a text", (_, said) => new Response(said.join("\n"))],
  ["JSON", (_, said) => MockHttp.json(inJson(said))],
  ["a redirect", (_, __, url) => new Response(url, { status: 307, headers: { location: url } })],
  [
    "an error of a node",
    rpc((one, said) => MockHttp.error(one, -32000, said.join(" | "), inJson(said))),
  ],
  [
    "a revert",
    rpc((one, said) => MockHttp.error(one, 3, `reverted: ${said.join(" | ")}`, inJson(said))),
  ],
  [
    "a revert whose bytes are what was sent",
    rpc((one, said) => MockHttp.error(one, 3, "reverted", said.find(isHex) ?? said[0])),
  ],
  ["a result nobody can read", rpc((one, said) => MockHttp.result(one, inJson(said)))],
  ["a result that is a text", rpc((one, said) => MockHttp.result(one, said.join(" | ")))],
];

/** The ways a request has no answer, as runtimes and clients say them. */
const unanswered: ReadonlyArray<readonly [string, (said: ReadonlyArray<string>) => unknown]> = [
  [
    "nobody listening",
    (said) =>
      new TypeError("fetch failed", {
        cause: Object.assign(new Error(`getaddrinfo ENOTFOUND ${said.join(" | ")}`), {
          code: "ENOTFOUND",
          hostname: said[1],
        }),
      }),
  ],
  ["several attempts", (said) => new AggregateError(said.map((text) => new Error(text)))],
  ["what is no error", (said) => said.join(" | ")],
];

/** Each way a server fails a request, as the client it is asked with. */
export const servers = (saying: Saying) => [
  ...answers.map(
    ([name, answer]) =>
      [
        name,
        MockFetch.make(({ body, headers, url }) =>
          Effect.sync(() =>
            answer(body === "" ? undefined : JSON.parse(body), saying(url, headers), url),
          ),
        ),
      ] as const,
  ),
  ...unanswered.map(
    ([name, why]) =>
      [name, MockFetch.make(({ headers, url }) => Effect.fail(why(saying(url, headers))))] as const,
  ),
];

/** Each way a WebSocket fails, as what a transport opens one with. */
export const sockets = (saying: Saying) =>
  (["throws", "refuses", "closes", "answers", "gives a result", "pushes"] as const).map(
    (behaviour) =>
      [
        `a socket that ${behaviour}`,
        (url: string): globalThis.WebSocket => {
          const said = saying(url, {}).join(" | ");
          if (behaviour === "throws") throw new SyntaxError(`The URL '${said}' is invalid.`);
          return new Repeating(url, said, behaviour) as unknown as globalThis.WebSocket;
        },
      ] as const,
  );

type Behaviour = "refuses" | "closes" | "answers" | "gives a result" | "pushes";

/** A socket whose events hold the URL, as those of a runtime do. */
class Repeating extends EventTarget {
  readyState = 0;
  readonly url: string;
  readonly said: string;
  readonly behaviour: Behaviour;
  constructor(url: string, said: string, behaviour: Behaviour) {
    super();
    this.url = url;
    this.said = said;
    this.behaviour = behaviour;
    queueMicrotask(() => {
      if (behaviour !== "refuses") {
        this.readyState = 1;
        this.dispatchEvent(new Event("open"));
        return;
      }
      const error = new Error(said);
      this.dispatchEvent(Object.assign(new Event("error"), { error, message: said }));
      this.close(1006, said);
    });
  }
  send(text: string) {
    if (this.behaviour === "closes") return queueMicrotask(() => this.close(1011, this.said));
    const request = JSON.parse(text);
    if (this.behaviour === "answers") {
      this.message(MockHttp.error(request, -32000, this.said, inJson([this.said])));
    } else if (this.behaviour === "gives a result") {
      this.message(MockHttp.result(request, inJson([this.said])));
    } else {
      this.message(MockHttp.result(request, request.method === "eth_chainId" ? "0x7a69" : "0x1"));
      if (request.method !== "eth_subscribe") return;
      const params = { subscription: "0x1", result: inJson([this.said]) };
      this.message({ jsonrpc: "2.0", method: "eth_subscription", params });
    }
  }
  message(body: object) {
    const event = Object.assign(new Event("message"), { data: JSON.stringify(body) });
    queueMicrotask(() => this.dispatchEvent(event));
  }
  close(code = 1000, reason = "") {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason }));
  }
}
