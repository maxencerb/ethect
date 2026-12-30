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
 * ```
 *
 * `http/ask.ts` says what is asked again, and what each refusal is. `http/shapes.ts` has what is written
 * and read.
 *
 * A post that is asked again may have arrived the first time: the service then says that it has it,
 * and that is what was asked. Once one answer was lost, whatever comes after it, a failure says
 * that the service may have the transaction (`mayHaveIt`). So does one of reading back what it took. An
 * `HttpClient` that posts again by itself gives its last answer alone: those before it count as lost.
 */
import { Effect, Layer, Option, Predicate, type Redacted, Stream } from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import { askingInSpan, neverElsewhere } from "../../internal/client.ts";
import { type Codec, decodeResult } from "../../internal/codec.ts";
import { SafeQueueError } from "../../internal/safeError.ts";
import * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { bytesOf } from "../hash.ts";
import type * as Safe from "../Safe.ts";
import type { AtOptions, Entry, HostedOptions, Queued } from "../SafeQueue.ts";
import { byKey } from "../signatures.ts";
import { ofEntry } from "../transaction.ts";
import { type Answer, asking, type Service } from "./http/ask.ts";
import { bodyOf, entryOf, pageSchema, signatureOf, transactionSchema } from "./http/shapes.ts";
import { SafeQueue } from "./service.ts";

/** The service of Safe{Wallet}: the one place its API key goes to. */
const HOSTED = "https://api.safe.global/queue";

/** How many transactions a page has, and how many are read at most. */
const PAGE = 100;
const MOST = 2000;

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

// --- the queue ------------------------------------------------------------------------

/** The queue of a service. Nothing is asked while it is built. */
const layer = (options: Service): Layer.Layer<SafeQueue, never, HttpClient.HttpClient> =>
  Layer.effect(SafeQueue)(
    Effect.map(askingInSpan(neverElsewhere), (spanned) => {
      const { clean, failed, get, post } = asking(spanned, options);
      const reading = <S extends Codec>(what: string, schema: S) => {
        const decode = decodeResult(what, schema);
        return (answer: Answer): Effect.Effect<S["Type"], SafeQueueError> =>
          Effect.catch(decode(answer.body), () =>
            // its cause holds the answer, which may repeat what the service was asked with
            Effect.flatMap(Effect.option(Effect.flip(decode(clean(answer)))), (cause) =>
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

      /** The transactions of a Safe that were not executed, a page at a time. */
      const pages = (of: string) =>
        Stream.paginate(
          0,
          Effect.fnUntraced(function* (offset: number) {
            const { next, results } = yield* page(
              yield* get(`/queue?safes=${of}&nonceOrder=asc&limit=${PAGE}&offset=${offset}`),
            );
            const read = offset + results.length;
            const isLast = next === undefined || results.length === 0;
            // cut short, it would hide the last nonces, and the next transaction would take one
            if (!isLast && read >= MOST) {
              return yield* failed(
                { _tag: "Unreadable" },
                `More than ${MOST} transactions wait for this Safe`,
              );
            }
            return [results.map(entryOf), isLast ? Option.none() : Option.some(read)] as const;
          }),
        );

      return {
        put,
        get: ({ safeTxHash }) => ofHash(safeTxHash),
        waiting: ({ safe, chainId }) =>
          Stream.runCollect(pages(`${Address.checksum(safe)}:${chainId}`)),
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
