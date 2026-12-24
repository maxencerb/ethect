/**
 * Safe's queue service, over HTTP: `/api/v1/multisig-transactions` of its queue, the one
 * Safe{Wallet} shows its owners.
 *
 * ```text
 * put       POST …                         the fields, the signatures, the app that asks
 *             409: it has it already       GET …/{hash}, then POST …/{hash}/signatures with those
 *                                          it does not have. None is missing: nothing is posted
 * get       GET …/{hash}
 * waiting   GET …/queue?safes={safe}:{chainId}&nonceOrder=asc&limit=100, and the pages after it
 *
 * 401, 403           "Unauthorized"
 * 404                "NotFound"
 * 429                it says in how many seconds it takes more: waited for when that is 30 or fewer,
 *                    three times. "RateLimited" with `retryAt` otherwise
 * other 4xx          "Refused", with its words
 * 5xx, no answer     asked twice more, after 0.5 and 1 s. Then "Unavailable"
 * ```
 *
 * A post that is asked again may have arrived the first time: the service then says that it has it,
 * and that is what was asked. The API key goes to Safe's own hosts, over https, and nowhere else. It
 * is in no failure, and neither is a secret URL. No trace header is added: it would tell the service
 * about the program, and a browser refuses a request that has one.
 */
import {
  DateTime,
  Duration,
  Effect,
  flow,
  Layer,
  Option,
  Predicate,
  Redacted,
  Schedule,
  Schema,
} from "effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type { CodecError } from "../../errors/CodecError.ts";
import { type Codec, decodeResult } from "../../internal/codec.ts";
import { SafeQueueError } from "../../internal/safeError.ts";
import { nullish } from "../../internal/schema.ts";
import * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { reveal, throughout, withoutUrl } from "../../transport/url.ts";
import { operationOf } from "../hash.ts";
import type * as Safe from "../Safe.ts";
import type { Entry, Options } from "../SafeQueue.ts";
import { pack, read as readSignature } from "../signatures.ts";
import { SafeQueue } from "./service.ts";

const DEFAULT = "https://api.safe.global/queue";

/** The hosts of Safe that take its API keys. */
const HOSTS = ["api.safe.global", "api.5afe.dev"];

/** How long one request has, its body included. */
const TIMEOUT = "15 seconds";

/** The longest wait the service can ask for that is made here, in seconds. */
const PATIENCE = 30;

/** How many transactions a page has, and how many are read at most. */
const PAGE = 100;
const MOST = 2000;

// --- what it answers --------------------------------------------------------------

const count = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));
/** A number it writes as text or as JSON's own. */
const countOf = Schema.Union([count, Schema.NumberFromString.pipe(Schema.check(Schema.isInt()))]);

const transactionSchema = Schema.Struct({
  safeTxHash: Hash.schema,
  chainId: countOf,
  safe: Address.wireSchema,
  to: nullish(Address.wireSchema),
  value: Schema.BigIntFromString,
  data: nullish(Hex.schema),
  operation: Schema.Literals([0, 1]),
  safeTxGas: Schema.BigIntFromString,
  baseGas: Schema.BigIntFromString,
  gasPrice: Schema.BigIntFromString,
  gasToken: nullish(Address.wireSchema),
  refundReceiver: nullish(Address.wireSchema),
  nonce: countOf,
  proposer: nullish(Address.wireSchema),
  created: nullish(Schema.String),
  notes: nullish(Schema.String),
  originName: nullish(Schema.String),
  originUrl: nullish(Schema.String),
  confirmations: Schema.Array(Schema.Struct({ owner: Address.wireSchema, signature: Hex.schema })),
});
const pageSchema = Schema.Struct({
  next: nullish(Schema.String),
  results: Schema.Array(transactionSchema),
});

const entryOf = (told: typeof transactionSchema.Type): Entry => {
  const { created, data = "0x", notes, operation, originName, originUrl, proposer } = told;
  const proposedAt = Option.getOrUndefined(DateTime.make(created ?? ""));
  return {
    safe: told.safe,
    chainId: told.chainId,
    safeTxHash: told.safeTxHash,
    fields: {
      // what it writes as null is zero in what the owners sign
      to: told.to ?? Address.zero,
      value: told.value,
      data,
      operation: operation === 1 ? "delegatecall" : "call",
      safeTxGas: told.safeTxGas,
      baseGas: told.baseGas,
      gasPrice: told.gasPrice,
      gasToken: told.gasToken ?? Address.zero,
      refundReceiver: told.refundReceiver ?? Address.zero,
      nonce: told.nonce,
    },
    confirmations: told.confirmations.flatMap(
      ({ owner, signature }) => readSignature(owner, signature) ?? [],
    ),
    ...(notes && { note: notes }),
    ...(originName && { origin: { name: originName, ...(originUrl && { url: originUrl }) } }),
    ...(proposer && { proposedBy: proposer }),
    ...(proposedAt && { proposedAt: DateTime.toUtc(proposedAt) }),
  };
};

// --- what it is told ----------------------------------------------------------------

/** The signature of an owner as the contract reads it: that of a contract says whose it is. */
const signatureOf = (confirmation: Safe.Confirmation) =>
  confirmation.contract === true
    ? Effect.mapError(
        Effect.fromResult(pack([confirmation])),
        ({ message }) => new SafeQueueError({ reason: "Refused", message }),
      )
    : Effect.succeed(confirmation.signature);

const bodyOf = (
  { chainId, fields, note, origin: own, safe }: Entry,
  signatures: ReadonlyArray<Hex.Hex>,
  app: Options["origin"],
) => {
  const origin = own ?? app;
  return {
    chainId,
    safe: Address.checksum(safe),
    to: Address.checksum(fields.to),
    value: String(fields.value),
    data: fields.data,
    operation: operationOf(fields.operation),
    safeTxGas: String(fields.safeTxGas),
    baseGas: String(fields.baseGas),
    gasPrice: String(fields.gasPrice),
    gasToken: Address.checksum(fields.gasToken),
    refundReceiver: Address.checksum(fields.refundReceiver),
    nonce: String(fields.nonce),
    signatures,
    ...(note !== undefined && { notes: note }),
    ...(origin !== undefined && {
      originName: origin.name,
      ...(origin.url !== undefined && { originUrl: origin.url }),
    }),
  };
};

// --- one request ----------------------------------------------------------------------

interface Answer {
  readonly status: number;
  readonly body: unknown;
  /** In how many seconds it takes more requests, when it says so. */
  readonly reset: number | undefined;
}

/** What the service says went wrong: a text, or one per field. */
const wordsOf = (body: unknown): string => {
  const detail = Predicate.hasProperty(body, "detail") ? body.detail : body;
  if (Predicate.isString(detail)) return detail;
  if (detail === undefined || detail === null) return "it does not say why";
  return JSON.stringify(detail);
};

const isSafes = (url: string): boolean => {
  try {
    const { hostname, protocol } = new URL(url);
    return protocol === "https:" && HOSTS.includes(hostname);
  } catch {
    return false;
  }
};

/** What asks the service, whichever it is. */
const asking = (client: HttpClient.HttpClient, { apiKey, url = DEFAULT }: Options) => {
  const base = reveal(url).replace(/\/+$/, "");
  const key = apiKey !== undefined && isSafes(base) ? apiKey : undefined;
  // The client names a span by the URL it asks: for a secret one it records none.
  const execute = flow(
    client.execute,
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Redacted.isRedacted(url)
      ? Effect.provideService(HttpClient.TracerDisabledWhen, () => true)
      : (request) => request,
  );
  const secrets: ReadonlyArray<(text: string) => string> = [
    ...(apiKey === undefined
      ? []
      : [(text: string) => text.replaceAll(Redacted.value(apiKey) || "\0", "<redacted>")]),
    ...(Redacted.isRedacted(url) ? [withoutUrl(url)] : []),
  ];
  const hidden = (text: string) => secrets.reduce((said, hide) => hide(said), text);

  const failed = (
    reason: SafeQueueError["reason"],
    message: string,
    more: { readonly retryAt?: DateTime.Utc; readonly cause?: CodecError } = {},
  ) => new SafeQueueError({ reason, message: hidden(message), ...more });

  const once = (request: HttpClientRequest.HttpClientRequest) =>
    execute(key === undefined ? request : HttpClientRequest.bearerToken(request, key)).pipe(
      Effect.flatMap((response) =>
        Effect.map(response.text, (text): Answer => {
          const reset = Number(response.headers["x-ratelimit-reset"] ?? Number.NaN);
          return {
            status: response.status,
            body: Option.getOrElse(parsed(text), () => text),
            reset: Number.isFinite(reset) && reset >= 0 ? reset : undefined,
          };
        }),
      ),
      Effect.timeout(TIMEOUT),
      Effect.mapError(() =>
        failed("Unavailable", "The queue service of the Safe cannot be reached, or did not answer"),
      ),
      Effect.flatMap((answer) =>
        answer.status >= 500
          ? Effect.fail(
              failed(
                "Unavailable",
                `The queue service of the Safe answered with HTTP status ${answer.status}: ${wordsOf(answer.body)}`,
              ),
            )
          : Effect.succeed(answer),
      ),
      Effect.retry(Schedule.upTo(Schedule.exponential("500 millis"), { times: 2 })),
    );

  /** An answer, once the service takes requests: it is waited for when it says in how long. */
  const patiently = (
    request: HttpClientRequest.HttpClientRequest,
    waits = 3,
  ): Effect.Effect<Answer, SafeQueueError> =>
    Effect.flatMap(once(request), (answer) => {
      if (answer.status !== 429) return Effect.succeed(answer);
      const { reset } = answer;
      if (waits > 0 && reset !== undefined && reset <= PATIENCE) {
        // the count of the service starts again at a whole second: a little after is safer
        return Effect.delay(patiently(request, waits - 1), Duration.millis(reset * 1000 + 250));
      }
      return Effect.flatMap(DateTime.now, (now) =>
        Effect.fail(
          failed(
            "RateLimited",
            `The queue service of the Safe had too many requests${apiKey === undefined ? ": with an API key, the limits are higher" : ""}`,
            reset === undefined ? {} : { retryAt: DateTime.add(now, { seconds: reset }) },
          ),
        ),
      );
    });

  const refusals = (answer: Answer): Effect.Effect<Answer, SafeQueueError> => {
    if (answer.status < 400 || answer.status === 409) return Effect.succeed(answer);
    const said = wordsOf(answer.body);
    if (answer.status === 401 || answer.status === 403) {
      return Effect.fail(
        failed(
          "Unauthorized",
          key === undefined
            ? `The queue service of the Safe wants an API key: ${said}`
            : `The queue service of the Safe refuses this API key: ${said}`,
        ),
      );
    }
    return Effect.fail(
      failed(
        answer.status === 404 ? "NotFound" : "Refused",
        `The queue service of the Safe answered with HTTP status ${answer.status}: ${said}`,
      ),
    );
  };

  const path = `${base}/api/v1/multisig-transactions`;
  return {
    failed,
    /** What the service answered, without what is secret in any text of it. */
    clean: throughout(hidden),
    get: (at: string) => Effect.flatMap(patiently(HttpClientRequest.get(`${path}${at}`)), refusals),
    post: (at: string, body: unknown) =>
      Effect.flatMap(
        patiently(
          HttpClientRequest.post(`${path}${at}`).pipe(HttpClientRequest.bodyJsonUnsafe(body)),
        ),
        refusals,
      ),
  };
};

const parsed = Option.liftThrowable((text: string) => JSON.parse(text) as unknown);

// --- the queue ------------------------------------------------------------------------

/** The queue of a service. Nothing is asked while it is built. */
export const layer = (
  options: Options = {},
): Layer.Layer<SafeQueue, never, HttpClient.HttpClient> =>
  Layer.effect(SafeQueue)(
    Effect.map(HttpClient.HttpClient, (client) => {
      const { clean, failed, get, post } = asking(client, options);
      const reading = <S extends Codec>(what: string, schema: S) => {
        const decode = decodeResult(what, schema);
        return ({ body }: Answer): Effect.Effect<S["Type"], SafeQueueError> =>
          Effect.catch(decode(body), () =>
            // its cause holds the answer, which may repeat what the service was asked with
            Effect.flatMap(Effect.option(Effect.flip(decode(clean(body)))), (cause) =>
              Effect.fail(
                failed(
                  "Unreadable",
                  `The queue service of the Safe answered ${what} in a shape that cannot be read`,
                  Option.match(cause, { onNone: () => ({}), onSome: (cause) => ({ cause }) }),
                ),
              ),
            ),
          );
      };
      const transaction = reading("a transaction", transactionSchema);
      const page = reading("a queue", pageSchema);

      const ofHash = (safeTxHash: Hash.Hash) =>
        Effect.map(Effect.flatMap(get(`/${safeTxHash}`), transaction), entryOf);

      const put = Effect.fnUntraced(function* (entry: Entry) {
        const { confirmations, safeTxHash } = entry;
        const signatures = yield* Effect.forEach(confirmations, signatureOf);
        const answer = yield* post("", bodyOf(entry, signatures, options.origin));
        if (answer.status !== 409) return;
        // it has this transaction: what it lacks of the signatures is added
        const known = yield* ofHash(safeTxHash);
        const signed = new Set(known.confirmations.map(({ owner }) => owner));
        const more = confirmations.filter(({ owner }) => !signed.has(owner));
        if (more.length === 0) return;
        yield* post(`/${safeTxHash}/signatures`, {
          signatures: yield* Effect.forEach(more, signatureOf),
        });
      });

      const after = (
        of: string,
        offset: number,
      ): Effect.Effect<ReadonlyArray<Entry>, SafeQueueError> =>
        Effect.flatMap(
          Effect.flatMap(
            get(`/queue?safes=${of}&nonceOrder=asc&limit=${PAGE}&offset=${offset}`),
            page,
          ),
          ({ next, results }) => {
            const entries = results.map(entryOf);
            const more = offset + results.length;
            if (next === undefined || results.length === 0) return Effect.succeed(entries);
            // cut short, it would hide the last nonces, and the next transaction would take one
            return more >= MOST
              ? Effect.fail(
                  failed("Unreadable", `More than ${MOST} transactions wait for this Safe`),
                )
              : Effect.map(after(of, more), (others) => [...entries, ...others]);
          },
        );

      return {
        put,
        get: ({ safeTxHash }) => ofHash(safeTxHash),
        waiting: ({ safe, chainId }) => after(`${Address.checksum(safe)}:${chainId}`, 0),
      };
    }),
  );
