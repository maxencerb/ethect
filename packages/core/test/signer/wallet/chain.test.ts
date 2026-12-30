import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Scheduler } from "effect";
import { TestClock } from "effect/testing";
import { isNight } from "../../harness/night.ts";
import * as Chain from "../../../src/signer/wallet/chain.ts";
import { over as linked } from "../../../src/wallets/connection/wallet.ts";
import {
  alice,
  asked,
  deaf,
  gives,
  HASH,
  node,
  on,
  over,
  paramsOf,
  refuses,
  submission,
  tagged,
  wallet,
} from "./scripted.ts";

/** Lets what was asked reach the wallet, and what follows from it be done. */
const turn = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve))).pipe(
  Effect.repeat({ times: 5 }),
);

/** What a signer fails with at once. One that waits, for its turn or for the wallet, fails the test. */
const refusedNow = <A, E, R>(signing: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(Effect.flip(signing));
    yield* turn;
    if (fiber.pollUnsafe() === undefined) assert.fail("it was not refused: it still waits");
    return yield* Fiber.join(fiber);
  });

/** What a wallet that sends transactions and batches answers. */
const sending = { eth_sendTransaction: gives(HASH), wallet_sendCalls: gives({ id: "0x01" }) };

describe("Signer.wallet: the chain of the wallet", () => {
  it.effect("is asked before every signature: nothing it said is kept", () =>
    Effect.gen(function* () {
      const { provider } = on(1, sending);
      const signer = yield* over(provider);
      yield* signer.submit(submission);
      yield* signer.submit(submission);
      assert.deepStrictEqual(asked(provider), [
        "eth_chainId",
        "eth_sendTransaction",
        "eth_chainId",
        "eth_sendTransaction",
      ]);
    }).pipe(node()),
  );

  it.effect("is seen to have changed, though the wallet said nothing of it", () =>
    Effect.gen(function* () {
      const { provider, state } = on(1, sending);
      const signer = yield* over(provider);
      yield* signer.submit(submission);
      // the user changes chain in the wallet, and no event says so
      state.chainId = 10;
      yield* signer.submit(submission);
      // the signature for chain 1 did not go to chain 10: the wallet was brought back first
      assert.deepStrictEqual(asked(provider), [
        "eth_chainId",
        "eth_sendTransaction",
        "eth_chainId",
        "wallet_switchEthereumChain",
        "eth_chainId",
        "eth_sendTransaction",
      ]);
      assert.deepStrictEqual(paramsOf(provider, "wallet_switchEthereumChain"), [
        [{ chainId: "0x1" }],
      ]);
    }).pipe(node()),
  );

  it.effect("is not taken from chainChanged: the wallet is asked", () =>
    Effect.gen(function* () {
      const { provider } = on(1, sending);
      const signer = yield* over(provider);
      // an event that names another chain than the one the wallet answers changes nothing
      provider.emit("chainChanged", "0xa");
      yield* signer.submit(submission);
      assert.deepStrictEqual(asked(provider), ["eth_chainId", "eth_sendTransaction"]);
    }).pipe(node()),
  );

  it.effect("is asked of a provider that cannot be listened to, as of any other", () =>
    Effect.gen(function* () {
      const { provider } = on(1, sending);
      const signer = yield* over(deaf(provider));
      yield* signer.submit({ ...submission, chainId: 10 });
      assert.deepStrictEqual(asked(provider), [
        "eth_chainId",
        "wallet_switchEthereumChain",
        "eth_chainId",
        "eth_sendTransaction",
      ]);
    }).pipe(node()),
  );
});

describe('Signer.wallet: a wallet on another chain, with "switch"', () => {
  it.effect("is asked to switch, then where it is, before it signs", () =>
    Effect.gen(function* () {
      const { provider } = on(1, sending);
      // no option means "switch"
      const signer = yield* over(provider);
      const pending = yield* signer.submit({ ...submission, chainId: 10 });
      assert.strictEqual(pending.chainId, 10);
      assert.deepStrictEqual(asked(provider), [
        "eth_chainId",
        "wallet_switchEthereumChain",
        "eth_chainId",
        "eth_sendTransaction",
      ]);
      assert.deepStrictEqual(paramsOf(provider, "wallet_switchEthereumChain"), [
        [{ chainId: "0xa" }],
      ]);
      // it is there now: the next signature asks where it is, and no switch
      const explicit = yield* over(provider, { onWrongChain: "switch" });
      yield* explicit.submit({ ...submission, chainId: 10 });
      assert.deepStrictEqual(asked(provider).slice(4), ["eth_chainId", "eth_sendTransaction"]);
    }).pipe(node()),
  );

  it.effect("signs nothing when it says it switched and did not", () =>
    Effect.gen(function* () {
      const { provider } = on(1, sending, () => 1);
      const signer = yield* over(provider);
      const failing = yield* Effect.forkChild(signer.submit({ ...submission, chainId: 10 }));
      yield* turn;
      yield* TestClock.adjust("2 seconds");
      const error = yield* refusedNow(Fiber.join(failing));
      assert.strictEqual(tagged(error), "SignerError ChainMismatch");
      assert.strictEqual(
        error.message,
        "The wallet said it switched to chain 10, and it is on chain 1",
      );
      assert.notInclude(asked(provider), "eth_sendTransaction");
    }).pipe(node()),
  );

  it.effect("signs once it is there, when it says it switched a moment before", () =>
    Effect.gen(function* () {
      const { provider, state } = on(1, {
        wallet_switchEthereumChain: () => Effect.succeed(null),
        eth_sendTransaction: gives(HASH),
      });
      const signer = yield* over(provider);
      const sending = yield* Effect.forkChild(signer.submit({ ...submission, chainId: 10 }));
      yield* turn;
      state.chainId = 10;
      yield* TestClock.adjust("1 second");
      assert.strictEqual((yield* Fiber.join(sending)).chainId, 10);
    }).pipe(node(10)),
  );

  it.effect("fails with UnknownChain when the wallet has no such chain (4902)", () =>
    Effect.gen(function* () {
      const provider = wallet({
        eth_chainId: gives("0x1"),
        wallet_switchEthereumChain: refuses(4902),
        eth_sendTransaction: gives(HASH),
      });
      const signer = yield* over(provider);
      const error = yield* Effect.flip(signer.submit({ ...submission, chainId: 10 }));
      assert.strictEqual(tagged(error), "SignerError UnknownChain");
      assert.strictEqual(
        error._tag === "SignerError" && error.cause?._tag === "RpcError" && error.cause.code,
        4902,
      );
      assert.include(error.message, "The wallet does not know chain 10");
      assert.notInclude(asked(provider), "eth_sendTransaction");
    }).pipe(node()),
  );

  it.effect("reads an invalid request (-32600) as a chain the wallet does not know", () =>
    Effect.gen(function* () {
      const provider = wallet({
        eth_chainId: gives("0x1"),
        wallet_switchEthereumChain: refuses(-32600),
      });
      const signer = yield* over(provider);
      const error = yield* Effect.flip(signer.submit({ ...submission, chainId: 10 }));
      assert.strictEqual(tagged(error), "SignerError UnknownChain");
    }).pipe(node()),
  );

  it.effect("fails with SignerRejected when the user refuses to switch", () =>
    Effect.gen(function* () {
      const provider = wallet({
        eth_chainId: gives("0x1"),
        wallet_switchEthereumChain: refuses(4001),
        eth_sendTransaction: gives(HASH),
      });
      const signer = yield* over(provider);
      const error = yield* Effect.flip(signer.submit({ ...submission, chainId: 10 }));
      assert.strictEqual(error._tag, "SignerRejected");
      assert.strictEqual(error.message, "The user refused to switch to chain 10");
      assert.strictEqual(error._tag === "SignerRejected" && error.chainId, 10);
      assert.notInclude(asked(provider), "eth_sendTransaction");
    }).pipe(node()),
  );

  it.effect("switches for a batch as for a transaction, before the batch is sent", () =>
    Effect.gen(function* () {
      const { provider } = on(1, sending);
      const signer = yield* over(provider);
      const calls = [submission.calls[0], submission.calls[0]];
      yield* signer.submit({ ...submission, calls, chainId: 10 });
      assert.deepStrictEqual(asked(provider), [
        "eth_chainId",
        "wallet_switchEthereumChain",
        "eth_chainId",
        "wallet_sendCalls",
      ]);
      assert.strictEqual((paramsOf(provider, "wallet_sendCalls")[0] as any)[0].chainId, "0xa");
    }).pipe(node()),
  );
});

describe('Signer.wallet: a wallet on another chain, with "fail"', () => {
  it.effect("fails with ChainMismatch, and the wallet is asked nothing more", () =>
    Effect.gen(function* () {
      const { provider } = on(1, sending);
      const signer = yield* over(provider, { onWrongChain: "fail" });
      const error = yield* Effect.flip(signer.submit({ ...submission, chainId: 10 }));
      assert.strictEqual(tagged(error), "SignerError ChainMismatch");
      assert.strictEqual(
        error.message,
        "The wallet is on chain 1, and what it is asked to sign is for chain 10",
      );
      assert.deepStrictEqual(asked(provider), ["eth_chainId"]);
      // on its own chain it signs
      assert.strictEqual((yield* signer.submit(submission)).from, alice);
    }).pipe(node()),
  );
});

describe("Signer.wallet: signatures asked at the same time", () => {
  it.effect("are each signed on their own chain: one never moves the wallet under another", () =>
    Effect.gen(function* () {
      /** The chain the wallet was on when it was asked for each transaction, by its value. */
      const signedOn: Record<string, number> = {};
      const state = { chainId: 1 };
      const provider = wallet({
        eth_chainId: () => Effect.sync(() => `0x${state.chainId.toString(16)}`),
        wallet_switchEthereumChain: ([{ chainId }]) =>
          Effect.sync(() => {
            state.chainId = Number(chainId);
            return null;
          }),
        eth_sendTransaction: ([{ value }]) =>
          Effect.sync(() => {
            signedOn[value] = state.chainId;
            return HASH;
          }),
      });
      const signer = yield* over(provider);
      const send = (chainId: number, value: bigint) =>
        signer.submit({ ...submission, chainId, calls: [{ ...submission.calls[0], value }] });
      yield* Effect.all([send(10, 2n), send(1, 3n), send(10, 4n), send(8453, 5n), send(1, 6n)], {
        concurrency: "unbounded",
      });
      assert.deepStrictEqual(signedOn, {
        "0x2": 10,
        "0x3": 1,
        "0x4": 10,
        "0x5": 8453,
        "0x6": 1,
      });
    }).pipe(node()),
  );

  it.effect("wait for the one before, and go on when it was refused or interrupted", () =>
    Effect.gen(function* () {
      let open: ((answer: unknown) => void) | undefined;
      const provider = wallet({
        eth_chainId: gives("0x1"),
        // the first prompt stays open until the test answers it
        eth_sendTransaction: () =>
          open === undefined
            ? Effect.promise(() => new Promise((resolve) => (open = resolve)))
            : Effect.succeed(HASH),
      });
      const signer = yield* over(provider);
      const first = yield* Effect.forkChild(signer.submit(submission));
      yield* Effect.repeat(Effect.yieldNow, { until: () => open !== undefined });
      const second = yield* Effect.forkChild(signer.submit(submission));
      yield* Effect.yieldNow;
      // the second is asked nothing while the first prompt is open, not even its chain
      assert.deepStrictEqual(asked(provider), ["eth_chainId", "eth_sendTransaction"]);
      // what asks for no signature does not wait
      assert.strictEqual(tagged(yield* Effect.flip(signer.accounts)), "SignerError Unsupported");
      yield* Fiber.interrupt(first);
      assert.strictEqual((yield* Fiber.join(second))._tag, "Transactions");
      assert.strictEqual(paramsOf(provider, "eth_sendTransaction").length, 2);
    }).pipe(node()),
  );

  it.effect("hold the next one back for a minute, and still hear their own answer", () =>
    Effect.gen(function* () {
      const answers: Array<(answer: unknown) => void> = [];
      const provider = wallet({
        eth_chainId: gives("0x1"),
        eth_sendTransaction: () =>
          Effect.promise(() => new Promise((resolve) => void answers.push(resolve))),
      });
      const signer = yield* over(provider);
      const submitting = Effect.forkChild(signer.submit(submission));
      /** How many prompts the wallet was given, once everything that can run has. */
      const prompts = Effect.map(turn, () => answers.length);

      const first = yield* submitting;
      assert.strictEqual(yield* prompts, 1);
      const second = yield* submitting;
      const third = yield* submitting;
      yield* TestClock.adjust("1 minute");
      assert.strictEqual(yield* prompts, 1);
      yield* TestClock.adjust("1 second");
      assert.strictEqual(yield* prompts, 2);

      // the phone is taken up again: the first is answered, and lets nobody in a second time
      answers[0]!(HASH);
      assert.strictEqual((yield* Fiber.join(first))._tag, "Transactions");
      assert.strictEqual(yield* prompts, 2);
      answers[1]!(HASH);
      yield* Fiber.join(second);
      assert.strictEqual(yield* prompts, 3);
      yield* Fiber.interrupt(third);

      // one that is given up late lets nobody in either
      const fourth = yield* submitting;
      yield* turn;
      yield* TestClock.adjust("61 seconds");
      const fifth = yield* submitting;
      assert.strictEqual(yield* prompts, 5);
      yield* Fiber.interrupt(fourth);
      const sixth = yield* submitting;
      assert.strictEqual(yield* prompts, 5);
      yield* Fiber.interrupt(fifth);
      assert.strictEqual(yield* prompts, 6);
      yield* Fiber.interrupt(sixth);
    }).pipe(node()),
  );

  /** A wallet that keeps what it is asked until the test answers, and moves when it says it switched. */
  const patient = (chainId = 1) => {
    const state = { chainId };
    const waiting: Array<{ readonly method: string; readonly answer: () => void }> = [];
    const kept = (method: string, result: () => unknown) => (): Effect.Effect<unknown> =>
      Effect.promise(
        () =>
          new Promise((resolve) => {
            waiting.push({ method, answer: () => resolve(result()) });
          }),
      );
    const provider = wallet({
      eth_chainId: () => Effect.sync(() => `0x${state.chainId.toString(16)}`),
      wallet_switchEthereumChain: ([{ chainId }]) =>
        kept("switch", () => {
          state.chainId = Number(chainId);
          return null;
        })(),
      eth_sendTransaction: kept("send", () => HASH),
    });
    return { kept, provider, state, waiting };
  };

  it.effect(
    "while the wallet asks its user to go to a chain, one for another chain is refused at once",
    () =>
      Effect.gen(function* () {
        const { provider, state, waiting } = patient();
        const signer = yield* over(provider);
        const first = yield* Effect.forkChild(signer.submit({ ...submission, chainId: 10 }));
        yield* turn;
        // Its user may still agree to go to chain 10, and then sign the second one there.
        const refused = yield* refusedNow(signer.submit(submission));
        assert.strictEqual(tagged(refused), "SignerError RequestPending");
        assert.strictEqual(
          refused.message,
          "The wallet still asks its user to go to chain 10, and this is for chain 1: once it is there, it may sign this one there. Answer the request that waits in the wallet, or close it. If the wallet shows none, load the page again",
        );
        assert.strictEqual(waiting.length, 1);

        // The switch is answered: the first signs where it was meant to, and the second can be asked.
        waiting[0]!.answer();
        yield* turn;
        assert.strictEqual(state.chainId, 10);
        waiting[1]!.answer();
        assert.strictEqual((yield* Fiber.join(first)).chainId, 10);
        const third = yield* Effect.forkChild(signer.submit(submission));
        yield* turn;
        waiting[2]!.answer();
        yield* turn;
        waiting[3]!.answer();
        yield* Fiber.join(third);
        assert.deepStrictEqual(
          waiting.map(({ method }) => method),
          ["switch", "send", "switch", "send"],
        );
      }).pipe(node()),
  );

  it.effect("so it is after the app gave the first one up, until its user answers", () =>
    Effect.gen(function* () {
      const { provider, state, waiting } = patient();
      const signer = yield* over(provider);
      const first = yield* Effect.forkChild(signer.submit({ ...submission, chainId: 10 }));
      yield* turn;
      yield* Fiber.interrupt(first);
      const refused = yield* refusedNow(signer.submit(submission));
      assert.strictEqual(tagged(refused), "SignerError RequestPending");
      // one for the chain it is asked to go to is no danger
      const second = yield* Effect.forkChild(signer.submit({ ...submission, chainId: 10 }));
      yield* turn;
      assert.strictEqual(waiting.length, 2);
      yield* Fiber.interrupt(second);
      // a wallet that goes there, and never says so: nothing is left to agree to
      state.chainId = 10;
      const third = yield* Effect.forkChild(signer.submit({ ...submission, chainId: 10 }));
      yield* turn;
      assert.strictEqual(waiting[2]?.method, "send");
      waiting[2]!.answer();
      yield* Fiber.join(third);
    }).pipe(node()),
  );

  it.effect(
    "a wallet that does not say which chain it is on holds the next one back for a minute",
    () =>
      Effect.gen(function* () {
        const asks: Array<() => void> = [];
        const { provider, state, waiting } = patient();
        const slow = wallet({
          eth_chainId: () =>
            asks.length === 0
              ? Effect.promise(() => new Promise((resolve) => void asks.push(() => resolve("0x1"))))
              : Effect.sync(() => `0x${state.chainId.toString(16)}`),
          wallet_switchEthereumChain: (params) =>
            Effect.promise(() =>
              provider.request({ method: "wallet_switchEthereumChain", params }),
            ),
          eth_sendTransaction: (params) =>
            Effect.promise(() => provider.request({ method: "eth_sendTransaction", params })),
        });
        const signer = yield* over(slow);
        const first = yield* Effect.forkChild(signer.submit({ ...submission, chainId: 10 }));
        yield* turn;
        const second = yield* Effect.forkChild(signer.submit(submission));
        yield* TestClock.adjust("1 minute");
        yield* turn;
        assert.deepStrictEqual(waiting, []);
        yield* TestClock.adjust("1 second");
        yield* turn;
        assert.strictEqual(waiting.length, 1);
        // It says so now. The wallet is not moved under the prompt of the second.
        asks[0]!();
        yield* turn;
        assert.deepStrictEqual(
          waiting.map(({ method }) => method),
          ["send"],
        );
        waiting[0]!.answer();
        yield* Fiber.join(second);
        yield* turn;
        assert.deepStrictEqual(
          waiting.map(({ method }) => method),
          ["send", "switch"],
        );
        yield* Fiber.interrupt(first);
      }).pipe(node()),
  );

  /** A wallet that sends on the chain it is on when its user approves, as Rainbow does. */
  const rainbow = () => {
    const { kept, state, waiting } = patient();
    const sent: Array<readonly [value: string, on: number]> = [];
    const provider = wallet({
      eth_chainId: () => Effect.sync(() => `0x${state.chainId.toString(16)}`),
      wallet_switchEthereumChain: ([{ chainId }]) =>
        Effect.sync(() => {
          state.chainId = Number(chainId);
          return null;
        }),
      eth_sendTransaction: ([{ value }]) =>
        kept("send", () => {
          sent.push([value, state.chainId]);
          return HASH;
        })(),
    });
    return { provider, sent, state, waiting };
  };
  const paying = (chainId: number, value: bigint) => ({
    ...submission,
    chainId,
    calls: [{ ...submission.calls[0], value }] as const,
  });

  it.effect("the wallet is not moved while a payment waits in it, however long it waits", () =>
    Effect.gen(function* () {
      const { provider, sent, waiting } = rainbow();
      const signer = yield* over(provider);
      const first = yield* Effect.forkChild(signer.submit(paying(1, 1000n)));
      yield* turn;
      const second = yield* Effect.forkChild(Effect.flip(signer.submit(paying(10, 7n))));
      yield* TestClock.adjust("61 seconds");
      const refused = yield* Fiber.join(second);
      assert.strictEqual(tagged(refused), "SignerError RequestPending");
      assert.strictEqual(
        refused.message,
        "The wallet still asks its user to sign for chain 1, and this is for chain 10: once the wallet is moved, it may sign the first one there. Answer the request that waits in the wallet, or close it. If the wallet shows none, load the page again",
      );
      // nothing of the second reached the wallet: no payment, and no switch
      assert.deepStrictEqual(asked(provider), [
        "eth_chainId",
        "eth_sendTransaction",
        "eth_chainId",
      ]);

      // one for the chain it is on goes, while the first still waits
      const third = yield* Effect.forkChild(signer.submit(paying(1, 3n)));
      yield* turn;
      assert.strictEqual(waiting.length, 2);

      // approved late, each is sent where it was meant to be
      waiting[0]!.answer();
      waiting[1]!.answer();
      yield* Fiber.join(first);
      yield* Fiber.join(third);
      assert.deepStrictEqual(sent, [
        ["0x3e8", 1],
        ["0x3", 1],
      ]);

      // and nothing waits any more: the other chain is reached
      const fourth = yield* Effect.forkChild(signer.submit(paying(10, 7n)));
      yield* turn;
      waiting[2]!.answer();
      yield* Fiber.join(fourth);
      assert.deepStrictEqual(sent[2], ["0x7", 10]);
    }).pipe(node()),
  );

  it.effect("nor while one waits that the app gave up", () =>
    Effect.gen(function* () {
      const { provider, sent, waiting } = rainbow();
      const signer = yield* over(provider);
      const first = yield* Effect.forkChild(signer.submit(paying(1, 1000n)));
      yield* turn;
      yield* Fiber.interrupt(first);
      const error = yield* Effect.flip(signer.submit(paying(10, 7n)));
      assert.strictEqual(tagged(error), "SignerError RequestPending");
      assert.notInclude(asked(provider), "wallet_switchEthereumChain");
      // its user approves it all the same
      waiting[0]!.answer();
      yield* turn;
      assert.deepStrictEqual(sent, [["0x3e8", 1]]);
      const second = yield* Effect.forkChild(signer.submit(paying(10, 7n)));
      yield* turn;
      waiting[1]!.answer();
      yield* Fiber.join(second);
      assert.deepStrictEqual(sent[1], ["0x7", 10]);
    }).pipe(node()),
  );

  it.effect("nor by another signer of the same wallet, as one made for each click", () =>
    Effect.gen(function* () {
      const { provider, sent, waiting } = rainbow();
      const first = yield* Effect.forkChild(
        Effect.scoped(Effect.flatMap(over(provider), (one) => one.submit(paying(1, 1000n)))),
      );
      yield* turn;
      const second = yield* Effect.flatMap(over(provider), (another) =>
        another.submit(paying(10, 7n)),
      ).pipe(Effect.scoped, Effect.forkChild);
      yield* TestClock.adjust("61 seconds");
      assert.strictEqual(
        tagged(yield* refusedNow(Fiber.join(second))),
        "SignerError RequestPending",
      );
      assert.notInclude(asked(provider), "wallet_switchEthereumChain");
      waiting[0]!.answer();
      yield* Fiber.join(first);
      assert.deepStrictEqual(sent, [["0x3e8", 1]]);
    }).pipe(node()),
  );

  describe("a payment that waits in the wallet, once the app gave it up, is over", () => {
    /** One is asked for on chain 1, and given up. The wallet never answers it. */
    const lost = Effect.gen(function* () {
      const made = rainbow();
      const signer = yield* over(made.provider);
      const first = yield* Effect.forkChild(signer.submit(paying(1, 1000n)));
      yield* turn;
      yield* Fiber.interrupt(first);
      const held = Effect.map(refusedNow(signer.submit(paying(10, 7n))), (error) =>
        assert.strictEqual(tagged(error), "SignerError RequestPending"),
      );
      yield* held;
      const goes = Effect.gen(function* () {
        const second = yield* Effect.forkChild(signer.submit(paying(10, 7n)));
        yield* turn;
        assert.strictEqual(made.waiting.length, 2);
        made.waiting[1]!.answer();
        yield* Fiber.join(second);
        assert.deepStrictEqual(made.sent, [["0x7", 10]]);
      });
      return { ...made, goes, held };
    });

    it.effect("when its user takes another account", () =>
      Effect.gen(function* () {
        const { goes, provider } = yield* lost;
        provider.emit("accountsChanged", [alice]);
        yield* turn;
        yield* goes;
      }).pipe(node()),
    );

    it.effect("when its user moves the wallet, whether it says so or not", () =>
      Effect.gen(function* () {
        for (const says of [true, false]) {
          const { goes, provider, state } = yield* lost;
          state.chainId = 10;
          if (says) provider.emit("chainChanged", "0xa");
          yield* turn;
          yield* goes;
        }
      }).pipe(node()),
    );

    it.effect("and not after a day, nor by an event that comes late", () =>
      Effect.gen(function* () {
        const { held, provider } = yield* lost;
        yield* TestClock.adjust("1 day");
        yield* held;
        // It names the chain of a moment ago: the wallet is asked, and is on chain 1.
        provider.emit("chainChanged", "0xa");
        yield* turn;
        yield* held;
      }).pipe(node()),
    );

    it.effect("and the wallet is listened to no more", () =>
      Effect.gen(function* () {
        const { provider } = yield* lost;
        const listening = () =>
          provider.listenerCount("accountsChanged") + provider.listenerCount("chainChanged");
        const before = listening();
        provider.emit("accountsChanged", [alice]);
        yield* turn;
        // What is left is the signer's own.
        assert.strictEqual(listening(), before - 2);
      }).pipe(node()),
    );
  });

  it.effect("a switch asked for twice holds one for the chain before, though the wallet went", () =>
    Effect.gen(function* () {
      const { provider, state, waiting } = patient();
      const signer = yield* over(provider);
      for (const _ of [1, 2]) {
        const click = yield* Effect.forkChild(signer.submit({ ...submission, chainId: 10 }));
        yield* turn;
        yield* Fiber.interrupt(click);
      }
      waiting[0]!.answer();
      yield* turn;
      assert.strictEqual(state.chainId, 10);
      // The second prompt is still there: agreed to under a payment for chain 1, it moves the wallet.
      const refused = yield* refusedNow(signer.submit(submission));
      assert.strictEqual(tagged(refused), "SignerError RequestPending");
      waiting[1]!.answer();
      yield* turn;
      const back = yield* Effect.forkChild(signer.submit(submission));
      yield* turn;
      assert.strictEqual(waiting[2]?.method, "switch");
      yield* Fiber.interrupt(back);
    }).pipe(node()),
  );

  it.effect("nothing is signed on a chain that the wallet is asked to leave meanwhile", () =>
    Effect.gen(function* () {
      const { kept, provider, state, waiting } = patient(5);
      // it says at once that it switched, and is there a moment later
      const early: typeof provider = {
        ...provider,
        request: (asked) =>
          asked.method === "wallet_switchEthereumChain"
            ? Promise.resolve(null)
            : provider.request(asked),
      };
      const signer = yield* over(early);
      const first = yield* Effect.forkChild(signer.submit({ ...submission, chainId: 5 }));
      yield* turn;
      // its user leaves the payment open, and moves the wallet
      yield* TestClock.adjust("61 seconds");
      state.chainId = 1;
      const second = yield* Effect.forkChild(
        Effect.flip(signer.submit({ ...submission, chainId: 10 })),
      );
      yield* turn;
      // the page asks for the chain of the first one, while the wallet is on its way to the other
      const { moved } = yield* Chain.make(early, linked(early), "switch");
      const move = yield* Effect.forkChild(
        moved(5, 1, (prompting) => prompting(kept("move", () => null)())),
      );
      yield* turn;
      state.chainId = 10;
      yield* TestClock.adjust("100 millis");
      assert.strictEqual(tagged(yield* Fiber.join(second)), "SignerError RequestPending");
      assert.deepStrictEqual(
        waiting.map(({ method }) => method),
        ["send", "move"],
      );
      yield* Fiber.interrupt(move);
      yield* Fiber.interrupt(first);
    }).pipe(node()),
  );

  it.effect("a wallet whose requests name their chain holds nothing back", () =>
    Effect.gen(function* () {
      const { provider, waiting } = rainbow();
      const signer = yield* over({ ...provider, namesChain: true });
      const first = yield* Effect.forkChild(signer.submit(paying(1, 1000n)));
      yield* turn;
      yield* Fiber.interrupt(first);
      const second = yield* Effect.forkChild(signer.submit(paying(10, 7n)));
      yield* turn;
      assert.strictEqual(waiting.length, 2);
      yield* Fiber.interrupt(second);
    }).pipe(node()),
  );

  it.effect("a wallet that refused, or could not, shows nothing any more", () =>
    Effect.gen(function* () {
      const state = { chainId: 1 };
      const provider = wallet({
        eth_chainId: () => Effect.sync(() => `0x${state.chainId.toString(16)}`),
        wallet_switchEthereumChain: ([{ chainId }]) =>
          Effect.sync(() => {
            state.chainId = Number(chainId);
            return null;
          }),
        eth_sendTransaction: (params) =>
          (state.chainId === 1 ? refuses(4001) : gives(HASH))(params),
      });
      const signer = yield* over(provider);
      const error = yield* Effect.flip(signer.submit(submission));
      assert.strictEqual(error._tag, "SignerRejected");
      assert.strictEqual((yield* signer.submit({ ...submission, chainId: 10 })).chainId, 10);
    }).pipe(node()),
  );

  describe("one that is given up lets the next in, and one at a time", () => {
    /** A wallet that is on the chain it is asked about, and says so at once. */
    const link = (() => Effect.succeed(1)) as unknown as Parameters<typeof Chain.make>[1];
    const pause = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));

    /** Whether two more get in, one after the other. */
    const goesOn = Effect.fnUntraced(function* (chain: Chain.Chain) {
      let inside = 0;
      let most = 0;
      let done = 0;
      const sign = Effect.gen(function* () {
        most = Math.max(most, ++inside);
        yield* Effect.yieldNow;
        inside--;
        done++;
      });
      const both = yield* Effect.forkChild(
        Effect.all([chain.on(1, "Send", sign), chain.on(1, "Send", sign)], { concurrency: 2 }),
      );
      yield* Effect.repeat(pause, { until: () => done === 2, times: 20 });
      yield* Fiber.interrupt(both);
      return done === 2 && most === 1;
    });

    // Effect gives another fiber a turn after 2,048 steps of one: that is where it is given up. By
    // day, the steps around it: a permit taken in one step and guarded in the next is lost there.
    it.effect("at each of its first 2,100 steps", () =>
      Effect.gen(function* () {
        for (let steps = isNight ? 1 : 1_980; steps <= 2_100; steps++) {
          const chain = yield* Chain.make(wallet({}), link, "switch");
          const before = Effect.forEach(Array.from({ length: steps }), () => Effect.void);
          const given = yield* Effect.forkChild(
            Effect.andThen(before, chain.on(1, "Send", Effect.never)),
            {
              startImmediately: true,
            },
          );
          yield* Fiber.interrupt(given);
          if (!(yield* goesOn(chain))) assert.fail(`given up at step ${steps}, it kept its turn`);
        }
      }),
    );

    it.effect("as its minute ends, whichever of the two is first", () =>
      Effect.gen(function* () {
        for (let steps = 2; steps <= 150; steps++) {
          const chain = yield* Chain.make(wallet({}), link, "switch");
          const given = yield* Effect.forkChild(
            Effect.provideService(
              chain.on(1, "Send", Effect.never),
              Scheduler.MaxOpsBeforeYield,
              steps,
            ),
          );
          yield* pause;
          yield* TestClock.adjust("61 seconds");
          yield* Fiber.interrupt(given);
          if (!(yield* goesOn(chain)))
            assert.fail(`with a turn of ${steps} steps, it kept its own`);
        }
      }),
    );
  });

  it.effect("give up their turn when they are given up while they wait for it", () =>
    Effect.gen(function* () {
      const provider = wallet({
        eth_chainId: gives("0x1"),
        eth_sendTransaction: () => Effect.never,
      });
      const signer = yield* over(provider);
      const first = yield* Effect.forkChild(signer.submit(submission));
      yield* turn;
      const second = yield* Effect.forkChild(signer.submit(submission));
      yield* turn;
      yield* Fiber.interrupt(second);
      yield* Fiber.interrupt(first);
      yield* Effect.forkChild(signer.submit(submission));
      yield* turn;
      assert.strictEqual(paramsOf(provider, "eth_sendTransaction").length, 2);
    }).pipe(node()),
  );
});
