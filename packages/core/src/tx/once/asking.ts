/** Claims a key and asks the signer, and writes each thing there before the next one happens. */
import { Cause, Deferred, Effect, identity, type Scope } from "effect";
import { randomBytes } from "../../crypto/random.ts";
import type { Input } from "../../internal/calls.ts";
import { isOurs, type Left, leaves, type Listener } from "../../internal/limit.ts";
import * as Mark from "../../internal/mark.ts";
import type * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { sender } from "../../signer/local/sender.ts";
import { Sender, type Signed } from "../../signer/service.ts";
import { type TxOnceError, TxUnsupported } from "../errors.ts";
import { limited, timedOut } from "../limited.ts";
import { checked } from "../onSigned.ts";
import { fromSigned } from "../signed.ts";
import { submit, together, wasChecked } from "../submit.ts";
import type { Failure, Handle, Pending, Step, SubmitCallsOptions } from "../Tx.ts";
import { besideSend, isUnsent, saysLittle } from "../unsent.ts";
import { type Asked, gaveUp, type Needs, Overtaken, type Refusal, type Service } from "./asked.ts";
import { read, type Sent, standing } from "./found.ts";
import * as Kept from "./kept.ts";
import { later, patiently } from "./writing.ts";

const notAsOne = (key: string) =>
  new TxUnsupported({
    reason: { _tag: "Atomic" },
    message: `These calls would be a transaction each, and "${key}" is one payment: nothing was sent. Give each call a key of its own. A signer with a key of the program runs them as one with Delegation.batching`,
  });

/**
 * The one transaction that the calls are. Of two, the first can be made and the second revert: a key
 * that is free again then would have the first one paid twice, and one that stays, the second one never.
 */
const asOne = (key: string, input: Input, options: SubmitCallsOptions) =>
  together(input, options).pipe(
    Effect.mapError((error) =>
      error._tag === "TxUnsupported" && error.reason._tag === "Atomic" ? notAsOne(key) : error,
    ),
    Effect.filterOrFail(
      ({ atomic }) => atomic,
      () => notAsOne(key),
    ),
  );

/** Claims the key and asks the signer, or gives what was sent under it. */
const asking = Effect.fnUntraced(function* (
  once: Service,
  asked: Asked,
  input: Input,
  signsHere: boolean,
  restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>,
): Effect.fn.Return<Sent, Refusal | Overtaken, Needs | Scope.Scope> {
  const { key, left, contents: calls, ...given } = asked;
  const id = Hex.fromBytes(yield* randomBytes(32)) as Hash.Hash;
  const asks = Kept.toJson({ _tag: "Asked", id, calls });
  const mark = signsHere ? Kept.toJson({ _tag: "Unsigned", id, calls }) : asks;
  /** What may be under the key of what was written or read here: a write that failed may be there. */
  let there: ReadonlyArray<string> = [mark];
  /** Puts a text in the place of what is there. */
  const put = (text: string | undefined) =>
    Effect.gen(function* () {
      const before = there;
      if (text !== undefined) there = [...before, text];
      for (const was of before) {
        if (yield* once.swap(key, was, text)) {
          if (text !== undefined) there = [text];
          return true;
        }
      }
      return false;
    });
  /** What is there when this one sent nothing: what reverted, while it can still run. */
  let rest: string | undefined;
  // what was not written, or was freed by another one, is free
  const free = Effect.suspend(() => Effect.ignore(patiently(put(rest))));

  // whoever has the key may have it sent after this one gave up
  const claiming = Effect.andThen(leaves("unnamed"), once.claim(key, mark));
  const found = yield* limited(claiming, yield* left, (reached) =>
    Effect.fail(timedOut(reached)),
  ).pipe(
    restore,
    Effect.onError(() => free),
  );
  // a store that writes twice what it did not hear of finds its own
  let options = given;
  if (found !== undefined && found !== mark) {
    const sent = yield* read(asked, found, id);
    if (sent !== undefined && !sent.isReverted) return sent;
    there = [found];
    if (sent !== undefined) {
      const { pending } = sent;
      const now = yield* limited(standing(key, pending), yield* left, () =>
        Effect.fail(timedOut({ left: pending, receipts: [] })),
      ).pipe(restore);
      if (now === "sent") return sent;
      if (now !== "never") {
        // the same transaction of the Safe, and one of the two can run: what is there stays until
        // this one is sent
        rest = found;
        signsHere = false;
        options = { ...given, from: pending.from, fields: { nonce: now } };
      }
    }
    // A wallet taking over from a key must replace "Unsigned" before it is asked. Otherwise
    // whoever finds it while the prompt is open, or after a lost answer, can pay again.
    if (rest === undefined && (sent !== undefined || !signsHere)) {
      if (!(yield* Effect.onError(patiently(put(mark)), () => free))) return yield* new Overtaken();
    }
  }
  /** Whoever wrote that they are about to sign may still do: that this one sent nothing says little. */
  const told: typeof besideSend = there[0] === mark ? identity : besideSend;

  // nobody was asked for a signature yet
  const planned: Effect.Effect<Step<unknown, unknown>, Failure<unknown>, Needs> = Effect.flatMap(
    // a wallet that keeps no limit is asked nothing, not even what it can do
    Sender.use((signer) => checked(signer, options, sender(signer, options.from), "sent")),
    (from) => asOne(key, input, from === undefined ? options : { ...options, from }),
  );
  const step = yield* limited(planned, yield* left, (reached) =>
    Effect.fail(timedOut(reached)),
  ).pipe(
    restore,
    Effect.onError(() => free),
    told,
  );
  /** Whether somebody was asked, or something may have left. */
  let isAsked = false;
  /** Whether this was cut before that. What still runs of it, in a fiber of its own, asks nobody. */
  let isCut = false;
  const naming = (sent: Handle) => rest ?? Kept.toJson({ _tag: "Asked", id, calls, sent });
  /** A handle is there before what it names leaves: a program that stops finds it again. */
  const name = (sent: Handle) => later(key, put(naming(sent)));
  /** What is there of a signer that names nothing. */
  let unnamed = asks;
  /** Whether what is there has a name. */
  let isNamed = rest !== undefined;
  const keeps = (sent: Left) =>
    Effect.suspend(() => {
      if (typeof sent !== "string" && sent._tag === "Handle") {
        isNamed = true;
        return name(sent);
      }
      // a signer of a program may pay in another way once that one was refused
      if (sent !== "unnamed" || !isNamed) return Effect.void;
      isNamed = false;
      return later(key, put(unnamed));
    }).pipe(
      Effect.andThen(
        Effect.suspend(() => {
          if (isCut) return Effect.interrupt;
          isAsked = sent !== "nothing";
          return Effect.void;
        }),
      ),
    );
  // a signer of a program names nothing: it was given the id of the batch
  if (
    rest === undefined &&
    !signsHere &&
    step.atomic &&
    step.calls.length > 1 &&
    !isOurs(yield* Sender)
  ) {
    const { from, chainId } = step;
    const batch: Handle = { _tag: "Handle", kind: "eip5792", id, from, chainId };
    unnamed = naming(batch);
    yield* name(batch);
  }

  /** What the wallet answers. It comes once nobody waits for it too: its prompt stays open. */
  const answer = Deferred.makeUnsafe<Pending, { readonly _tag: string }>();
  const hears: Listener["hears"] = (said) => Deferred.done(answer, said);

  /** The last transaction that was signed, and is there with its bytes. */
  let signed: Hash.Hash | undefined;
  /** What was signed is there before it leaves. Something else is: it does not leave. */
  const onSigned = (now: Signed) => {
    const text = Kept.toJson({ _tag: "Sent", calls, sent: fromSigned(now), raw: now.raw });
    return Effect.flatMap(patiently(put(text)), (done) => {
      signed = now.hash;
      return done ? Effect.void : Effect.fail(new Overtaken());
    });
  };
  const write = (sent: Pending) =>
    sent._tag === "Transactions" && sent.hashes.some((hash) => hash === signed)
      ? Effect.void
      : later(key, put(Kept.toJson({ _tag: "Sent", calls, sent })));
  /** What was written goes when nothing was sent. Of what was not kept, nothing left. */
  const refused = (error: { readonly _tag: string }) =>
    // a wallet that answers late says of a revert what it says to `Tx.submit`, which explains it
    isUnsent(error) || error._tag === "TxOnceError" || error._tag === "EstimateReverted"
      ? later(
          key,
          Effect.flatMap(put(rest), (done) =>
            // another one sends the same bytes: that they were refused here says little
            done ? Effect.succeed(true) : Effect.as(saysLittle(error), true),
          ),
        )
      : Effect.void;
  const late = Deferred.await(answer).pipe(Effect.tap(write), Effect.tapError(refused));
  const timeout = yield* left;
  const submitted = submit(step, {
    ...options,
    id,
    ...(signsHere
      ? { onSigned, [wasChecked]: true }
      : { once: { keeps, hears }, [wasChecked]: true }),
    ...(timeout && { timeout }),
  }) as Effect.Effect<Pending, Failure<unknown> | TxOnceError | Overtaken, Needs>;
  const pending = yield* restore(submitted).pipe(
    Effect.provideService(Mark.Marking, (fees, limit) => Mark.write(Mark.of(key), fees, limit)),
    Effect.tap(write),
    Effect.tapError((error) => {
      if (error._tag !== "TxLost" || error.pending === undefined) return refused(error);
      // a handle here is what the signer was asked for, and not what it said that it sent
      return error.pending._tag === "Handle" ? name(error.pending) : write(error.pending);
    }),
    // a page that is left, or a component that is taken away, before the wallet was asked. After, its
    // person may still answer
    Effect.onError((cause) => {
      if (isAsked && gaveUp(cause)) {
        return Effect.asVoid(Effect.forkDetach(Effect.exit(late), { startImmediately: true }));
      }
      if (signsHere || isAsked || Cause.hasFails(cause)) return Effect.void;
      isCut = true;
      return free;
    }),
    told,
  );
  return { text: there.at(-1)!, pending };
});

/** What was sent under the key, or is now. */
export const under: (
  once: Service,
  options: Asked,
  input: Input,
) => Effect.Effect<Sent, Refusal | Overtaken, Needs> = Effect.fnUntraced(
  function* (once, options, input) {
    const signer = yield* Sender;
    // a signer that cannot say it says why once it is asked to sign
    const { signsHere } = signer;
    // Until the key is read, a payment may already be on its way.
    const here =
      signsHere &&
      sender(signer, options.from).pipe(
        Effect.flatMap((account) =>
          Effect.map(signsHere(account), (here) => (here ? account : undefined)),
        ),
        Effect.orElseSucceed(() => undefined),
      );
    const from =
      here &&
      (yield* limited(Effect.andThen(leaves("unnamed"), here), yield* options.left, (reached) =>
        Effect.fail(timedOut(reached)),
      ));
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.scoped(
        asking(
          once,
          from === undefined ? options : { ...options, from },
          input,
          from !== undefined,
          restore,
        ),
      ),
    );
  },
);
