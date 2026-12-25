import { Deferred, Effect, Stream, SubscriptionRef } from "effect";
import { Signer } from "@ethect/core";
import { Wallet } from "@ethect/walletconnect/wallet";
import { recorded, resume } from "./activity.ts";
import { calls } from "./calls.ts";
import { chains } from "./ethect.ts";
import { typedData } from "./typedData.ts";
import { connecting, message, who, type Words } from "./words.ts";

/** What the screen shows, until the person answers or nobody waits any more. */
export interface Question {
  readonly id: string;
  readonly app: Wallet.Metadata;
  readonly words: Words;
  /** What a connected app asks. An app that wants to connect has none. */
  readonly request?: Wallet.Request;
  readonly answer: (yes: boolean) => void;
}

const open = Effect.runSync(SubscriptionRef.make<Question | undefined>(undefined));
const notice = Effect.runSync(SubscriptionRef.make(""));

/** The question that is open, if there is one: `Wallet.run` asks one at a time. */
export const question = SubscriptionRef.changes(open);
/** What just happened. */
export const notices = SubscriptionRef.changes(notice);
export const say = (text: string) => SubscriptionRef.set(notice, text);

const NOBODY = "Nobody waits for that answer any more: nothing was done in this tab";

/** Asks the person. The question closes when the app is gone, or when another tab answered. */
const confirm = (asked: Omit<Question, "id" | "answer">) =>
  Effect.gen(function* () {
    const answered = yield* Deferred.make<boolean>();
    const answer = (yes: boolean) => void Deferred.doneUnsafe(answered, Effect.succeed(yes));
    yield* SubscriptionRef.set(open, { ...asked, id: crypto.randomUUID(), answer });
    return yield* Deferred.await(answered);
  }).pipe(
    Effect.onInterrupt(() => say(NOBODY)),
    Effect.ensuring(SubscriptionRef.set(open, undefined)),
  );

/** What this wallet does. It signs no transaction that an app would send later, at a time of its own. */
const methods = Wallet.methods.filter((method) => method !== "eth_signTransaction");

const onProposal = (proposal: Wallet.Proposal) =>
  Effect.gen(function* () {
    const { app } = proposal;
    const offer = { chains, accounts: yield* Signer.accounts, methods };
    const session = yield* Effect.orElseSucceed(proposal.preview(offer), () => undefined);
    const yes = yield* confirm({ app, words: connecting(proposal, session) });
    if (!yes) {
      yield* proposal.reject;
      return yield* say("You refused, and the app knows it");
    }
    yield* proposal.approve(offer);
    yield* say(`Connected to ${who(app).name}`);
  }).pipe(Effect.catch(({ message }) => say(message)));

/** What a request asks, in words. The request that comes with them is the one to sign. */
const read = Effect.fnUntraced(function* (request: Wallet.Request) {
  const { ask, session } = request;
  switch (ask._tag) {
    case "Message":
      return { request, words: message(ask, session.app) };
    case "TypedData":
      return { request, words: typedData(ask.data) };
    case "Transaction":
    case "Calls":
      return yield* calls(request, ask);
    default: {
      const warnings = [`It asks for ${Wallet.visible(request.method)}`];
      return { request, words: { title: "This wallet cannot do this", warnings, facts: [] } };
    }
  }
});

/** The key of this wallet signs calls one by one. An app that wants all of them or none is told so. */
const ONE_BY_ONE = new Wallet.Refusal({
  code: 5760,
  message: "This wallet sends calls one by one",
});

const onRequest = (asked: Wallet.Request) =>
  Effect.gen(function* () {
    const { app } = asked.session;
    const { ask } = asked;
    if (ask._tag === "Calls" && ask.atomicRequired && ask.calls.length > 1) {
      return yield* asked.answerWith(Effect.fail(ONE_BY_ONE));
    }
    yield* say(`${who(app).name} asks for something. Finding out what it does…`);
    const { request, words } = yield* read(asked);
    yield* say("");
    if (!(yield* confirm({ app, words, request }))) {
      yield* request.reject;
      return yield* say("You refused, and the app knows it");
    }
    yield* say("Signing…");
    const isAnswered = yield* request.answerWith(
      recorded(request, words.title).pipe(
        Effect.tap(() => say("Done, and the app knows it")),
        Effect.tapError(({ message }) => say(message)),
      ),
    );
    if (!isAnswered) yield* say(NOBODY);
  });

/** The wallet, for as long as the page is open. */
export const live = Effect.all(
  [
    Wallet.run({ onProposal, onRequest }),
    resume,
    // An app that left, also while the wallet was closed.
    Wallet.ended.pipe(
      Stream.filter(({ _tag }) => _tag === "App"),
      Stream.runForEach(({ session }) => say(`${who(session.app).name} disconnected`)),
    ),
    // Seven more days for each app: a session ends a week after the wallet was last open.
    Wallet.sessions.pipe(
      Effect.flatMap(Effect.forEach((session) => Effect.ignore(session.extend))),
      Effect.ignore,
    ),
  ],
  { concurrency: "unbounded", discard: true },
);
