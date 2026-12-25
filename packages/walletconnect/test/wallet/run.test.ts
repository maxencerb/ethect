/** The loop of a wallet: which question is on the screen, when it closes, and what comes next. */
import { assert, describe, it } from "@effect/vitest";
import { Cause, Deferred, Effect, Fiber, Layer, Logger, type Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import type * as Signer from "@ethect/core/Signer";
import type * as Transport from "@ethect/core/Transport";
import { RelayError } from "../../src/relay/errors.ts";
import type { Relay } from "../../src/relay.ts";
import { Wallet } from "../../src/wallet.ts";
import * as App from "../harness/app.ts";
import { memory } from "../harness/ask.ts";
import { settled } from "../harness/clock.ts";
import * as Dapp from "../harness/dapp.ts";
import * as Phone from "../harness/phone.ts";
import { scripted } from "../harness/signing.ts";

const { alice } = Phone;

/** What a test puts on the screen of its wallet. */
interface Screens {
  readonly onRequest: (request: Wallet.Request) => Effect.Effect<unknown, unknown, Needs>;
  readonly onProposal: (proposal: Wallet.Proposal) => Effect.Effect<unknown, unknown, Needs>;
}
type Needs = Wallet.Wallet | Signer.Signer | Signer.Sender | Transport.Chains;

/** The text of a message, to tell the questions of a test apart. */
const textOf = ({ ask }: Wallet.Request) => (ask._tag === "Message" ? ask.text : ask._tag);
const textOfApp = ({ optional }: Wallet.Proposal) => `chains ${optional.chainIds.join(", ")}`;
const message = (text: string) => [Dapp.hexOf(text), alice];

/** A wallet that runs on the screens of a test, and apps that find it. */
const running = (
  screens: Partial<Screens>,
  options: {
    readonly signing?: Parameters<typeof scripted>[0];
    readonly relayOf?: (relay: Relay.Relay["Service"]) => Relay.Relay["Service"];
  } = {},
) =>
  Effect.gen(function* () {
    const relay = yield* memory;
    const wallet = yield* Phone.open(options.relayOf?.(relay) ?? relay, yield* App.store);
    const logged: Array<string> = [];
    const logger = Logger.make(({ cause, message }) => {
      const reasons = cause.reasons.length === 0 ? "" : String(Cause.squash(cause));
      logged.push(`${String(message)} ${reasons}`);
    });
    const handlers: Screens = {
      onProposal: ({ approve }) => approve({ chains: App.chains, accounts: [alice] }),
      onRequest: Wallet.answer,
      ...screens,
    };
    const loop = yield* Wallet.run(handlers).pipe(
      Effect.provide(
        Layer.mergeAll(
          scripted(options.signing ?? {}).layer,
          Layer.succeed(Wallet.Wallet)(wallet),
          Logger.layer([logger]),
        ),
      ),
      Effect.forkScoped,
    );
    /** An app that scans itself in. */
    const app: Effect.Effect<Dapp.Settled, never, Scope.Scope> = Effect.gen(function* () {
      const { settle, uri } = yield* Dapp.show(relay, Dapp.wishing([1, 8453], Wallet.methods));
      yield* wallet.pair(uri);
      return yield* settle();
    }).pipe(Effect.orDie);
    return { app, relay, wallet, logged, loop };
  });

/** Screens that stay open until the test closes them, and what is on them. */
const screens = () => {
  const open: Array<string | undefined> = [];
  const events: Array<string> = [];
  const show = (what: string | undefined) =>
    Effect.acquireUseRelease(
      Effect.sync(() => void (open.push(what), events.push(`open ${what}`))),
      () => Effect.never,
      () =>
        Effect.sync(() => void (open.splice(open.indexOf(what), 1), events.push(`close ${what}`))),
    );
  return { open, events, show };
};

describe("a wallet that runs", () => {
  it.effect("closes a question nobody waits for, and asks the next one", () =>
    Effect.gen(function* () {
      const { events, open, show } = screens();
      const { app, wallet } = yield* running({ onRequest: (request) => show(textOf(request)) });
      const [one, two] = [yield* app, yield* app];
      yield* one.ask("personal_sign", message("gone"));
      yield* two.ask("personal_sign", message("late"), { expiry: 60 });
      yield* two.ask("personal_sign", message("next"));
      yield* settled;
      // one at a time
      assert.deepStrictEqual(open, ["gone"]);
      yield* one.say("wc_sessionDelete", { code: 6000, message: "" });
      yield* settled;
      assert.deepStrictEqual(open, ["late"]);
      yield* TestClock.adjust("1 minute");
      yield* settled;
      assert.deepStrictEqual(open, ["next"]);
      assert.deepStrictEqual(events.slice(0, 4), [
        "open gone",
        "close gone",
        "open late",
        "close late",
      ]);
      assert.lengthOf(yield* wallet.sessions, 1);
    }),
  );

  it.effect("answers a read while a question is open", () =>
    Effect.gen(function* () {
      const { events, open, show } = screens();
      const { app } = yield* running({ onRequest: (request) => show(textOf(request)) });
      const [one, two] = [yield* app, yield* app];
      yield* one.ask("personal_sign", message("open"));
      yield* settled;
      for (const { ask } of [one, two]) {
        assert.strictEqual(yield* Effect.flatten(ask("eth_chainId", [])), "0x1");
      }
      assert.deepStrictEqual(open, ["open"]);
      assert.deepStrictEqual(events, ["open open"]);
    }),
  );

  it.effect("opens no app over a request, and none that left while it waited its turn", () =>
    Effect.gen(function* () {
      const { events, open, show } = screens();
      const { app, logged, relay, wallet } = yield* running({
        onRequest: (request) => show(textOf(request)),
        onProposal: (proposal) =>
          textOfApp(proposal) === "chains 1, 8453"
            ? proposal.approve({ chains: App.chains, accounts: [alice] })
            : show(textOfApp(proposal)),
      });
      const one = yield* app;
      yield* one.ask("personal_sign", message("pay"));
      yield* settled;
      const left = yield* Dapp.show(relay, Dapp.wishing([1]));
      yield* wallet.pair(left.uri);
      const stays = yield* Dapp.show(relay, Dapp.wishing([8453]));
      yield* wallet.pair(stays.uri);
      yield* settled;
      assert.deepStrictEqual(open, ["pay"]);
      yield* left.channel.tell(left.pairing, "wc_pairingDelete", { code: 6000, message: "" });
      yield* one.say("wc_sessionDelete", { code: 6000, message: "" });
      yield* settled;
      assert.deepStrictEqual(events, ["open pay", "close pay", "open chains 8453"]);
      assert.deepStrictEqual(logged, []);
    }),
  );

  it.effect("has nobody asked for a read, with no question open either", () =>
    Effect.gen(function* () {
      const asked: Array<string | undefined> = [];
      const { app } = yield* running({
        onRequest: (request) => {
          asked.push(textOf(request));
          return Wallet.answer(request);
        },
      });
      const { ask } = yield* app;
      assert.strictEqual(yield* Effect.flatten(ask("eth_chainId", [])), "0x1");
      yield* Effect.flatten(ask("personal_sign", message("one")));
      assert.strictEqual(yield* Effect.flatten(ask("eth_chainId", [])), "0x1");
      yield* settled;
      assert.deepStrictEqual(asked, ["one"]);
    }),
  );

  it.effect("runs until it is stopped, also when nothing more can come", () =>
    Effect.gen(function* () {
      const nothing = Layer.succeed(Wallet.Wallet)({
        pair: () => Effect.void,
        proposals: Stream.empty,
        requests: Stream.empty,
        sessions: Effect.succeed([]),
        changes: Stream.empty,
        ended: Stream.empty,
        batches: {
          get: () => Effect.succeed(undefined),
          set: () => Effect.void,
          remove: () => Effect.void,
        },
      });
      const loop = yield* Wallet.run({
        onProposal: () => Effect.void,
        onRequest: () => Effect.void,
      }).pipe(Effect.provide(Layer.merge(nothing, scripted({}).layer)), Effect.forkChild);
      yield* settled;
      assert.isUndefined(loop.pollUnsafe());
      yield* Fiber.interrupt(loop);
    }),
  );

  it.effect("goes on after a signer that breaks, and says what broke", () =>
    Effect.gen(function* () {
      let times = 0;
      const { app, logged } = yield* running(
        {},
        {
          signing: {
            signMessage: () =>
              Effect.suspend(() =>
                ++times === 1 ? Effect.die(new Error("a bug")) : Effect.succeed("0x51" as const),
              ),
          },
        },
      );
      const [one, two] = [yield* app, yield* app];
      const broken = yield* Effect.flip(Effect.flatten(one.ask("personal_sign", message("1"))));
      assert.include(broken.message, "It may have signed and sent it");
      assert.strictEqual(yield* Effect.flatten(two.ask("personal_sign", message("2"))), "0x51");
      assert.isTrue(logged.some((line) => line.includes("a bug")));
    }),
  );

  it.effect(
    "goes on after a handler that fails or breaks, and refuses nothing for the person",
    () =>
      Effect.gen(function* () {
        const { app, logged, wallet } = yield* running({
          onRequest: (request) =>
            Effect.gen(function* () {
              const text = textOf(request);
              if (text === "fails") return yield* Effect.fail(new Error("no screen"));
              if (text === "breaks") return yield* Effect.die(new Error("a bug"));
              yield* Wallet.answer(request);
            }),
        });
        const one = yield* app;
        const answers: Array<string> = [];
        for (const text of ["fails", "breaks"]) {
          const asking = yield* one.ask("personal_sign", message(text));
          yield* asking.pipe(
            Effect.exit,
            Effect.andThen(Effect.sync(() => answers.push(text))),
            Effect.forkScoped,
          );
        }
        assert.strictEqual(
          yield* Effect.flatten(one.ask("personal_sign", message("ok"))),
          "0x5161",
        );
        assert.deepStrictEqual(answers, []);
        assert.lengthOf(
          logged.filter((line) => line.includes("personal_sign of Test dapp was not answered")),
          2,
        );
        assert.isTrue(logged.some((line) => line.includes("no screen")));
        // it waits for whoever asks the person again
        assert.strictEqual(textOf(yield* Phone.next(wallet.requests)), "fails");
      }),
  );

  it.effect("lets a handler go on after its answer", () =>
    Effect.gen(function* () {
      const done: Array<string> = [];
      const after = (what: string) =>
        Effect.andThen(
          Effect.sleep("1 second"),
          Effect.sync(() => void done.push(what)),
        );
      const { app } = yield* running({
        onProposal: ({ approve }) =>
          Effect.andThen(approve({ chains: App.chains, accounts: [alice] }), after("connected")),
        onRequest: (request) =>
          Effect.andThen(
            textOf(request) === "no" ? request.reject : Wallet.answer(request),
            after(`answered ${textOf(request)}`),
          ),
      });
      const one = yield* app;
      yield* TestClock.adjust("1 second");
      for (const text of ["yes", "no"]) {
        yield* Effect.exit(Effect.flatten(one.ask("personal_sign", message(text))));
        yield* settled;
        yield* TestClock.adjust("1 second");
        yield* settled;
      }
      assert.deepStrictEqual(done, ["connected", "answered yes", "answered no"]);
    }),
  );

  it.effect("closes a question whose first answer did not go through", () =>
    Effect.gen(function* () {
      const { events, show } = screens();
      let away = true;
      const { relay, wallet } = yield* running(
        {
          onProposal: ({ approve }) =>
            Effect.catch(approve({ chains: App.chains, accounts: [alice] }), () => show("again?")),
        },
        {
          relayOf: (relay) => ({
            ...relay,
            publish: (message) =>
              Effect.suspend(() =>
                away && message.tag === 1102
                  ? Effect.fail(
                      new RelayError({ reason: { _tag: "Unreachable" }, message: "away" }),
                    )
                  : relay.publish(message),
              ),
          }),
        },
      );
      const { uri } = yield* Dapp.show(relay);
      yield* wallet.pair(uri);
      yield* settled;
      assert.deepStrictEqual(events, ["open again?"]);
      away = false;
      yield* TestClock.adjust("5 minutes");
      yield* settled;
      assert.deepStrictEqual(events, ["open again?", "close again?"]);
    }),
  );

  it.effect("closes a question whose answer fails once nobody waits, after it said why", () =>
    Effect.gen(function* () {
      const { events, open, show } = screens();
      const gate = yield* Deferred.make<void>();
      const { app, relay, wallet } = yield* running(
        {
          onProposal: ({ approve }) =>
            approve({ chains: App.chains, accounts: [alice] }).pipe(
              Effect.catch(({ message }) =>
                Effect.andThen(
                  Effect.sync(() => void events.push(message)),
                  show("again?"),
                ),
              ),
            ),
        },
        {
          relayOf: (relay) => ({
            ...relay,
            publish: (message) =>
              message.tag === 1102 && Deferred.isDoneUnsafe(gate) === false
                ? Effect.andThen(
                    Deferred.await(gate),
                    Effect.fail(
                      new RelayError({ reason: { _tag: "Unreachable" }, message: "away" }),
                    ),
                  )
                : relay.publish(message),
          }),
        },
      );
      const { uri } = yield* Dapp.show(relay);
      yield* wallet.pair(uri);
      yield* settled;
      // its yes is on its way while the time of the code ends, and then it does not get through
      yield* TestClock.adjust("5 minutes");
      yield* settled;
      assert.deepStrictEqual(events, []);
      yield* Deferred.succeed(gate, undefined);
      yield* settled;
      assert.deepStrictEqual(events, ["away", "open again?"]);
      yield* TestClock.adjust("5 seconds");
      yield* settled;
      assert.deepStrictEqual(open, []);
      // the next app is shown
      yield* app;
    }),
  );

  it.effect("says that a handler ended with no answer, and that the question still waits", () =>
    Effect.gen(function* () {
      const { app, logged, wallet } = yield* running({
        onRequest: (request) => (textOf(request) === "left" ? Effect.void : Wallet.answer(request)),
      });
      const one = yield* app;
      yield* one.ask("personal_sign", message("left"));
      assert.strictEqual(yield* Effect.flatten(one.ask("personal_sign", message("ok"))), "0x5161");
      yield* settled;
      assert.lengthOf(logged, 1);
      assert.include(logged[0], "personal_sign of Test dapp was not answered");
      assert.strictEqual(textOf(yield* Phone.next(wallet.requests)), "left");
    }),
  );

  it.effect("says of a yes that failed whether its question still waits", () =>
    Effect.gen(function* () {
      const told: Array<string> = [];
      const { logged, relay, wallet } = yield* running(
        {
          onProposal: ({ approve, app }) =>
            approve({ chains: App.chains, accounts: [alice] }).pipe(
              Effect.tapError(({ message }) => Effect.sync(() => void told.push(message))),
              // one handler catches it, and the other one does not
              Effect.catch((error) =>
                told.length === 2 ? Effect.fail(error) : Effect.succeed(app),
              ),
            ),
        },
        {
          relayOf: (relay) => ({
            ...relay,
            publish: (message) =>
              message.tag === 1102
                ? Effect.fail(new RelayError({ reason: { _tag: "Unreachable" }, message: "away" }))
                : relay.publish(message),
          }),
        },
      );
      const proposing = Effect.fnUntraced(function* (chain: number) {
        const { answer, uri } = yield* Dapp.show(relay, Dapp.wishing([chain]));
        yield* wallet.pair(uri);
        yield* settled;
        return answer;
      });
      // the two share no chain: the app was told, and nobody waits
      const answer = yield* proposing(10);
      assert.strictEqual((yield* Effect.flip(answer)).code, 5100);
      assert.lengthOf(told, 1);
      assert.deepStrictEqual(logged, []);
      yield* proposing(10);
      assert.lengthOf(logged, 1);
      assert.include(logged[0], "A proposal of Test dapp is over");
      // the relay does not have this yes: it can be said again
      yield* proposing(1);
      assert.lengthOf(logged, 2);
      assert.include(logged[1], "its handler ended, and the question still waits");
      assert.strictEqual((yield* Phone.next(wallet.proposals)).optional.chainIds[0], 1);
    }),
  );

  it.effect("closes its screens when it is stopped, and leaves what waits", () =>
    Effect.gen(function* () {
      const { events, show } = screens();
      const { app, loop, logged, wallet } = yield* running({
        onRequest: (request) => show(textOf(request)),
      });
      const one = yield* app;
      yield* one.ask("personal_sign", message("open"));
      yield* settled;
      yield* Fiber.interrupt(loop);
      assert.deepStrictEqual(events, ["open open", "close open"]);
      assert.deepStrictEqual(logged, []);
      const request = yield* Phone.next(wallet.requests);
      assert.strictEqual(textOf(request), "open");
    }),
  );

  it.effect("answers in the work it began, whatever closes meanwhile", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const { app } = yield* running(
        {},
        { signing: { signMessage: () => Effect.as(Deferred.await(gate), "0x51" as const) } },
      );
      const one = yield* app;
      const asking = yield* one.ask("personal_sign", message("slow"), { expiry: 60 });
      yield* settled;
      // the time of the request is over, and its person said yes before
      yield* TestClock.adjust("90 seconds");
      yield* Deferred.succeed(gate, undefined);
      assert.strictEqual(yield* asking, "0x51");
    }),
  );
});
