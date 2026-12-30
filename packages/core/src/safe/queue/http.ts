/**
 * Safe's queue service, over HTTP: `/api/v1/multisig-transactions` of its queue, the one
 * Safe{Wallet} shows its owners.
 *
 * ```text
 * put       POST …                         the fields, the signatures, the app that asks
 *             201, with this hash          it is kept
 *             409: it has it already       GET …/{hash}, hashed again, then POST …/{hash}/signatures
 *                                          with those it does not have. None is missing: nothing is
 *                                          posted. 409 there, another owner signed meanwhile: read
 *                                          again, three times at most
 *             any other 2xx                read back by its hash: the page of a proxy keeps nothing
 * get       GET …/{hash}
 * waiting   GET …/queue?safes={safe}:{chainId}&nonceOrder=asc&limit=100, and the pages after it
 *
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
 * A post that is asked again may have arrived the first time: the service then says that it has it,
 * and that is what was asked. Once one answer was lost, whatever comes after it, a failure says
 * that the service may have the transaction (`mayHaveIt`). So does one of reading back what it took. An
 * `HttpClient` that posts again by itself gives its last answer alone: those before it count as lost. The
 * API key goes to the service of
 * Safe{Wallet} alone. It is in no failure, and neither is a header or a secret URL. No trace header
 * is added: it would tell the service about the program, and a browser refuses a request that has
 * one.
 */
import {
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Predicate,
  Record,
  Redacted,
  Schedule,
  Schema,
} from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import type { CodecError } from "../../errors/CodecError.ts";
import { type Codec, decodeResult } from "../../internal/codec.ts";
import {
  type Ask,
  askingInSpan,
  neverElsewhere,
  requestOf,
  type Sent,
} from "../../internal/client.ts";
import { plainly } from "../../internal/quoted.ts";
import { SafeQueueError } from "../../internal/safeError.ts";
import { nullish } from "../../internal/schema.ts";
import * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import {
  attributesOf,
  named,
  reveal,
  throughout,
  without,
  withoutCarried,
} from "../../transport/url.ts";
import { bytesOf, operationOf } from "../hash.ts";
import type * as Safe from "../Safe.ts";
import type { AtOptions, Entry, HostedOptions, Origin, Queued } from "../SafeQueue.ts";
import { byKey, pack, read as readSignature } from "../signatures.ts";
import { ofEntry } from "../transaction.ts";
import { SafeQueue } from "./service.ts";

/** The service of Safe{Wallet}: the one place its API key goes to. */
const HOSTED = "https://api.safe.global/queue";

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
        ({ message }) => new SafeQueueError({ reason: { _tag: "Refused" }, message }),
      )
    : Effect.succeed(confirmation.signature);

const bodyOf = (
  { chainId, fields, note, origin: own, safe }: Entry,
  signatures: ReadonlyArray<Hex.Hex>,
  app: Origin | undefined,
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
  /** Where it leads, when it redirects, and empty when nobody says where. */
  readonly elsewhere: string | undefined;
  /** In how many seconds it takes more requests, when it says so. */
  readonly reset: number | undefined;
}

/**
 * The most a failure says of a text that is not the service's own, and of what it says of the
 * fields.
 */
const WORDS = 200;
const DETAILS = 1000;

const cut = (text: string, most: number) =>
  plainly(text.length > most ? `${text.slice(0, most)}…` : text);

/**
 * What the service says went wrong: a text, or one per field. A proxy before it answers with a
 * page. `hide` takes what is secret out before the text is cut: a part of a key is not found any
 * more.
 */
const wordsOf = (body: unknown, hide: (text: string) => string): string => {
  const said = ["detail", "error_msg"].flatMap((name) =>
    Predicate.hasProperty(body, name) && body[name] ? [body[name]] : [],
  );
  const [detail = body] = said;
  if (detail === undefined || detail === null || detail === "") return "it does not say why";
  if (!Predicate.isString(detail)) return cut(hide(JSON.stringify(detail)), DETAILS);
  if (/^\s*</.test(detail)) return "a page of HTML";
  return cut(hide(detail), said.length > 0 ? DETAILS : WORDS);
};

/**
 * Where a service is. An address with no host means something in a page alone, where it is one of
 * the site.
 */
const absolute = (url: string): string | undefined => {
  if (/^[a-z][a-z\d+.-]*:/i.test(url)) return url;
  const { location } = globalThis as { readonly location?: { readonly href?: string } };
  try {
    return new URL(url, location?.href).href;
  } catch {
    return undefined;
  }
};

/** A request to the service: a post when it has a body. */
interface Requested {
  readonly at: string;
  readonly body?: unknown;
}

/** A service: where it is, what each request has, and the app that asks. */
interface Service extends AtOptions {
  readonly url: string | Redacted.Redacted<string>;
  /** Set for the service of Safe{Wallet} alone. */
  readonly hosted?: { readonly apiKey: Redacted.Redacted<string> | undefined };
}

/** What asks the service, whichever it is. */
const asking = (
  spanned: (attributes: Record<string, string | number>) => Ask,
  { headers, hosted, url }: Service,
) => {
  const base = absolute(reveal(url))?.replace(/\/+$/, "") ?? "";
  const key = hosted?.apiKey;
  const address = Redacted.isRedacted(url) ? url : base;
  const ask = spanned(attributesOf(address));
  // a path is one of the site. Of anything else nobody knows what is in it
  const where = Redacted.isRedacted(url) || !String(url).startsWith("/") ? named(url) : url;
  /** What every request is made of: a post has a body, and nothing else has. */
  const requested = ({ at, body }: Requested) =>
    requestOf(
      `${path}${at}`,
      {
        ...(key !== undefined && { authorization: `Bearer ${Redacted.value(key)}` }),
        ...Record.mapEntries(headers ?? {}, (value, name) => [name.toLowerCase(), reveal(value)]),
      },
      body === undefined ? undefined : JSON.stringify(body),
    );
  /** The last request: the client of the program may add secrets of its own to each. */
  let last: Sent | undefined;
  // the URL of the service of Safe{Wallet} is everybody's
  const hiding = () => {
    const secrets = last?.secrets?.();
    return hosted === undefined
      ? without(address, { ...headers, ...secrets })
      : withoutCarried(base, { ...secrets, ...(key !== undefined && { Authorization: key }) });
  };
  const hidden = (text: string) => hiding()(text);

  const path = `${base}/api/v1/multisig-transactions`;

  const failed = (
    reason: SafeQueueError["reason"],
    message: string,
    more: { readonly cause?: CodecError } = {},
  ) => new SafeQueueError({ reason, message: hidden(message), ...more });

  /**
   * One request. `onLost` is told that no answer came, or one that says nothing of what was done:
   * also when the client of the program sent it twice by itself, and gives the last answer alone.
   */
  const once = (request: Requested, onLost: () => void) =>
    Effect.suspend(() => {
      const sent: Sent = { times: 0 };
      last = sent;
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
                `The queue service of the Safe answered with HTTP status ${answer.status}: ${wordsOf(answer.body, hidden)}`,
              ),
            )
          : Effect.succeed(answer),
      ),
      Effect.tapError(() => Effect.sync(onLost)),
      Effect.retry(Schedule.upTo(Schedule.exponential("500 millis"), { times: 2 })),
    );

  /** An answer, once the service takes requests: it is waited for when it says in how long. */
  const patiently = (
    request: Requested,
    onLost: () => void,
    waits = 3,
  ): Effect.Effect<Answer, SafeQueueError> =>
    Effect.flatMap(once(request, onLost), (answer) => {
      if (answer.status !== 429) return Effect.succeed(answer);
      const { reset } = answer;
      if (waits > 0 && reset !== undefined && reset <= PATIENCE) {
        // the count of the service starts again at a whole second: a little after is safer
        return Effect.delay(
          patiently(request, onLost, waits - 1),
          Duration.millis(reset * 1000 + 250),
        );
      }
      const words = wordsOf(answer.body, hidden);
      const why = words === "it does not say why" || words === "{}" ? "" : `: ${words}`;
      return Effect.flatMap(DateTime.now, (now) =>
        Effect.fail(
          failed(
            {
              _tag: "RateLimited",
              ...(reset !== undefined && { retryAt: DateTime.add(now, { seconds: reset }) }),
            },
            `The queue service of the Safe had too many requests${why}${hosted !== undefined && key === undefined ? ". With an API key, the limits are higher" : ""}`,
          ),
        ),
      );
    });

  const refusals = (answer: Answer): Effect.Effect<Answer, SafeQueueError> => {
    if (answer.elsewhere !== undefined) {
      return Effect.fail(
        failed(
          { _tag: "Refused" },
          `The queue service of the Safe redirects${answer.status === 0 ? "" : ` with HTTP status ${answer.status}`}${answer.elsewhere && ` to ${answer.elsewhere}`}: it is at another address than the one it was asked at, and nothing is sent there`,
        ),
      );
    }
    if (answer.status < 300 || answer.status === 409) return Effect.succeed(answer);
    const said = wordsOf(answer.body, hidden);
    if (answer.status === 401 || answer.status === 403) {
      return Effect.fail(
        failed(
          { _tag: "Unauthorized" },
          hosted === undefined
            ? `The queue service of the Safe answered with HTTP status ${answer.status}, which asks for a header it was not given, or refuses the one it was: ${said}`
            : key === undefined
              ? `The queue service of the Safe wants an API key: ${said}`
              : `The queue service of the Safe refuses this API key: ${said}`,
        ),
      );
    }
    return Effect.fail(
      failed(
        { _tag: answer.status === 404 ? "NotFound" : "Refused" },
        `The queue service of the Safe answered with HTTP status ${answer.status}: ${said}`,
      ),
    );
  };

  const asked = (request: Requested, onLost: () => void) =>
    base === ""
      ? Effect.fail(
          failed(
            { _tag: "Refused" },
            `The address of the queue service is ${where}: outside of a page it has to be absolute, https://…`,
          ),
        )
      : Effect.flatMap(patiently(request, onLost), refusals);
  return {
    failed,
    /** What the service answered, without what is secret in any text of it. */
    clean: (body: unknown) => throughout(hiding())(body),
    get: (at: string) => asked({ at }, () => undefined),
    post: (at: string, body: unknown, onLost: () => void = () => undefined) =>
      asked({ at, body }, onLost),
  };
};

/** The text under a name of what the service answered, in lowercase. None when it is no text. */
const textIn = (body: unknown, name: string): string | undefined => {
  const value = Predicate.hasProperty(body, name) ? body[name] : undefined;
  return Predicate.isString(value) ? value.toLowerCase() : undefined;
};

/** Whether the service says that it keeps a transaction: it answers with it. */
const keeps = ({ body }: Answer, safeTxHash: Hash.Hash): boolean =>
  textIn(body, "safeTxHash") === safeTxHash;

/** Whether it says that it keeps the signatures of these owners: it answers with each of them. */
const keepsAll = ({ body }: Answer, added: ReadonlyArray<Safe.Confirmation>): boolean => {
  const owners = new Set(
    Array.isArray(body) ? body.map((one: unknown) => textIn(one, "owner")) : [],
  );
  return added.every(({ owner }) => owners.has(owner));
};

/** What a failure of the queue holds. */
const plainOf = ({ reason, message, cause }: SafeQueueError) => ({
  reason,
  message,
  ...(cause !== undefined && { cause }),
});

/** It took a transaction, and cannot be asked whether it has it. */
const unsaid = (error: SafeQueueError) =>
  new SafeQueueError({ ...plainOf(error), mayHaveIt: true });

/** How many times the signatures it lacks are added, when other owners sign meanwhile. */
const ROUNDS = 3;

const parsed = Option.liftThrowable((text: string) => JSON.parse(text) as unknown);

// --- the queue ------------------------------------------------------------------------

/** The queue of a service. Nothing is asked while it is built. */
const layer = (options: Service): Layer.Layer<SafeQueue, never, HttpClient.HttpClient> =>
  Layer.effect(SafeQueue)(
    Effect.map(askingInSpan(neverElsewhere), (spanned) => {
      const { clean, failed, get, post } = asking(spanned, options);
      const reading = <S extends Codec>(what: string, schema: S) => {
        const decode = decodeResult(what, schema);
        return ({ body }: Answer): Effect.Effect<S["Type"], SafeQueueError> =>
          Effect.catch(decode(body), () =>
            // its cause holds the answer, which may repeat what the service was asked with
            Effect.flatMap(Effect.option(Effect.flip(decode(clean(body)))), (cause) =>
              Effect.fail(
                failed(
                  { _tag: "Unreadable" },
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

      /** The signatures of an entry that the service does not have, or has a false one for. */
      const lacking = Effect.fnUntraced(function* ({ confirmations, ...entry }: Entry) {
        const { safeTxHash } = entry;
        const told = yield* Effect.mapError(ofHash(safeTxHash), (error) =>
          error.reason._tag === "NotFound"
            ? failed(
                { _tag: "Unreadable" },
                `The queue service of the Safe was given ${safeTxHash}, and does not have it: is this the address of the service?`,
              )
            : unsaid(error),
        );
        const unreadable = ({ message }: { readonly message: string }) =>
          failed({ _tag: "Unreadable" }, message);
        const known = yield* Effect.mapError(
          // hashed again: a service that has another transaction under this hash has not this one
          Effect.fromResult(ofEntry(entry, told, { block: 0n, nonce: 0 })),
          unreadable,
        );
        const bytes = yield* Effect.mapError(Effect.fromResult(bytesOf(known)), unreadable);
        return confirmations.filter(({ contract, owner, signature }) =>
          known.confirmations.every(
            (one) =>
              one.owner !== owner ||
              (one.signature !== signature &&
                // the signature of a contract is the contract's to check
                (one.contract === true ? contract !== true : byKey(bytes, one) === undefined)),
          ),
        );
      });

      /** Adds the signatures it does not have to a transaction it has. */
      const complete = Effect.fnUntraced(function* (
        entry: Entry,
      ): Effect.fn.Return<Queued, SafeQueueError> {
        for (let round = 0; round < ROUNDS; round++) {
          const more = yield* lacking(entry);
          if (more.length === 0) return round === 0 ? "Unchanged" : "Signed";
          const signatures = yield* Effect.forEach(more, signatureOf);
          const added = post(`/${entry.safeTxHash}/signatures`, { signatures });
          const answer = yield* Effect.mapError(added, unsaid);
          if (answer.status !== 409 && keepsAll(answer, more)) return "Signed";
        }
        const left = yield* lacking(entry);
        if (left.length === 0) return "Signed";
        return yield* failed(
          { _tag: "Refused" },
          `The queue service of the Safe does not keep the signature of ${left.map(({ owner }) => owner).join(", ")}`,
        );
      });

      const put = (entry: Entry) =>
        Effect.suspend(() => {
          let isLost = false;
          return Effect.gen(function* () {
            const signatures = yield* Effect.forEach(entry.confirmations, signatureOf);
            const body = bodyOf(entry, signatures, options.origin);
            const answer = yield* post("", body, () => {
              isLost = true;
            });
            // it has this transaction already, or answered as no queue does
            const isNew = answer.status !== 409 && keeps(answer, entry.safeTxHash);
            const queued = isNew ? "Added" : yield* complete(entry);
            // the post whose answer was lost may be the one that added it
            return isLost && !isNew ? "Unknown" : queued;
          }).pipe(Effect.mapError((error) => (isLost ? unsaid(error) : error)));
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
                  failed(
                    { _tag: "Unreadable" },
                    `More than ${MOST} transactions wait for this Safe`,
                  ),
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

/** The service of Safe{Wallet}. */
export const hosted = ({ apiKey, ...options }: HostedOptions = {}): Layer.Layer<
  SafeQueue,
  never,
  HttpClient.HttpClient
> => layer({ ...options, url: HOSTED, hosted: { apiKey } });

/** A service of your own. */
export const at = (
  url: string | Redacted.Redacted<string>,
  options: AtOptions = {},
): Layer.Layer<SafeQueue, never, HttpClient.HttpClient> => layer({ ...options, url });
