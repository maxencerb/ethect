import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import type { MockProvider } from "../../../src/testing.ts";
import {
  alice,
  asked,
  deaf,
  gives,
  HASH,
  node,
  over,
  paramsOf,
  refuses,
  submission,
  tagged,
  wallet,
} from "./scripted.ts";

type State = { chainId: number; readonly provider: MockProvider.MockProvider };

/** What a wallet does when it is asked to change chain: by default it changes, and says so. */
const saysSo = (state: State) =>
  state.provider.emit("chainChanged", `0x${state.chainId.toString(16)}`);

/** A wallet on `chainId` that sends transactions and batches, and switches as `switching` says. */
const on = (chainId: number, switching: (state: State) => void = saysSo) => {
  const state = { chainId, provider: undefined as never as MockProvider.MockProvider };
  state.provider = wallet({
    eth_chainId: () => Effect.sync(() => `0x${state.chainId.toString(16)}`),
    eth_sendTransaction: gives(HASH),
    wallet_sendCalls: gives({ id: "0x01" }),
    wallet_switchEthereumChain: ([{ chainId }]) =>
      Effect.sync(() => {
        state.chainId = Number(chainId);
        switching(state);
        return null;
      }),
  });
  return state;
};

/** A user who changes chain in the wallet. */
const userSwitches = (state: ReturnType<typeof on>, chainId: number) => {
  state.chainId = chainId;
  state.provider.emit("chainChanged", `0x${chainId.toString(16)}`);
};

describe("Signer.wallet: the chain of the wallet", () => {
  it.effect("is asked once and kept", () =>
    Effect.gen(function* () {
      const { provider } = on(1);
      const signer = yield* over(provider);
      yield* signer.submit(submission);
      yield* signer.submit(submission);
      assert.deepStrictEqual(asked(provider), [
        "eth_chainId",
        "eth_sendTransaction",
        "eth_sendTransaction",
      ]);
    }).pipe(node()),
  );

  it.effect("is updated by chainChanged, with no request", () =>
    Effect.gen(function* () {
      const state = on(1);
      const signer = yield* over(state.provider);
      yield* signer.submit(submission);
      userSwitches(state, 10);
      yield* signer.submit({ ...submission, chainId: 10 });
      assert.deepStrictEqual(asked(state.provider), [
        "eth_chainId",
        "eth_sendTransaction",
        "eth_sendTransaction",
      ]);
      // and a signature for the chain it left asks it to come back
      yield* signer.submit(submission);
      assert.deepStrictEqual(paramsOf(state.provider, "wallet_switchEthereumChain"), [
        [{ chainId: "0x1" }],
      ]);
    }).pipe(node()),
  );

  it.effect("is asked again after a chainChanged that cannot be read", () =>
    Effect.gen(function* () {
      const state = on(1);
      const signer = yield* over(state.provider);
      yield* signer.submit(submission);
      state.provider.emit("chainChanged", "mainnet");
      yield* signer.submit(submission);
      assert.deepStrictEqual(asked(state.provider), [
        "eth_chainId",
        "eth_sendTransaction",
        "eth_chainId",
        "eth_sendTransaction",
      ]);
    }).pipe(node()),
  );

  it.effect("is the one of a change that came while the wallet was asked", () =>
    Effect.gen(function* () {
      // the wallet answers the chain it was on, after it said it changed
      const provider = wallet({
        eth_chainId: () =>
          Effect.sync(() => {
            provider.emit("chainChanged", "0xa");
            return "0x1";
          }),
        eth_sendTransaction: gives(HASH),
      });
      const signer = yield* over(provider);
      yield* signer.submit({ ...submission, chainId: 10 });
      assert.deepStrictEqual(asked(provider), ["eth_chainId", "eth_sendTransaction"]);
    }).pipe(node()),
  );
});

describe('Signer.wallet: a wallet on another chain, with "switch"', () => {
  it.effect("is asked to switch before it signs, and no option means that", () =>
    Effect.gen(function* () {
      const { provider } = on(1);
      const signer = yield* over(provider);
      const pending = yield* signer.submit({ ...submission, chainId: 10 });
      assert.strictEqual(pending.chainId, 10);
      assert.deepStrictEqual(asked(provider), [
        "eth_chainId",
        "wallet_switchEthereumChain",
        "eth_sendTransaction",
      ]);
      assert.deepStrictEqual(paramsOf(provider, "wallet_switchEthereumChain"), [
        [{ chainId: "0xa" }],
      ]);
      // it is there now: the next signature asks nothing
      yield* signer.submit({ ...submission, chainId: 10 });
      assert.strictEqual(asked(provider).length, 4);
    }).pipe(node()),
  );

  it.effect("is asked where it is when it switched without saying so", () =>
    Effect.gen(function* () {
      const { provider } = on(1, () => {});
      const signer = yield* over(provider, { onWrongChain: "switch" });
      yield* signer.submit({ ...submission, chainId: 10 });
      assert.deepStrictEqual(asked(provider), [
        "eth_chainId",
        "wallet_switchEthereumChain",
        "eth_chainId",
        "eth_sendTransaction",
      ]);
    }).pipe(node()),
  );

  it.effect("signs nothing when it says it switched and did not", () =>
    Effect.gen(function* () {
      const { provider } = on(1, (state) => {
        state.chainId = 1;
      });
      const signer = yield* over(provider);
      const error = yield* Effect.flip(signer.submit({ ...submission, chainId: 10 }));
      assert.strictEqual(error._tag === "SignerError" && error.reason, "ChainMismatch");
      assert.strictEqual(
        error.message,
        "The wallet said it switched to chain 10, and it is on chain 1",
      );
      assert.notInclude(asked(provider), "eth_sendTransaction");
    }).pipe(node()),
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
      assert.strictEqual(error._tag === "SignerError" && error.reason, "UnknownChain");
      assert.strictEqual(error._tag === "SignerError" && error.cause?.code, 4902);
      assert.include(error.message, "The wallet does not know chain 10");
      assert.notInclude(asked(provider), "eth_sendTransaction");
    }).pipe(node()),
  );

  it.effect("fails with Rejected when the user refuses to switch", () =>
    Effect.gen(function* () {
      const provider = wallet({
        eth_chainId: gives("0x1"),
        wallet_switchEthereumChain: refuses(4001),
        eth_sendTransaction: gives(HASH),
      });
      const signer = yield* over(provider);
      const error = yield* Effect.flip(signer.submit({ ...submission, chainId: 10 }));
      assert.strictEqual(error._tag, "Rejected");
      assert.strictEqual(error.message, "The user refused to switch to chain 10");
      assert.notInclude(asked(provider), "eth_sendTransaction");
    }).pipe(node()),
  );

  it.effect("switches for a batch as for a transaction, before the batch is sent", () =>
    Effect.gen(function* () {
      const { provider } = on(1);
      const signer = yield* over(provider);
      const calls = [submission.calls[0], submission.calls[0]];
      yield* signer.submit({ ...submission, calls, chainId: 10 });
      assert.deepStrictEqual(asked(provider), [
        "eth_chainId",
        "wallet_switchEthereumChain",
        "wallet_sendCalls",
      ]);
      assert.strictEqual((paramsOf(provider, "wallet_sendCalls")[0] as any)[0].chainId, "0xa");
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
            provider.emit("chainChanged", chainId);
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
      // the wallet is known to be on chain 1
      yield* send(1, 1n);
      yield* Effect.all([send(10, 2n), send(1, 3n), send(10, 4n), send(8453, 5n), send(1, 6n)], {
        concurrency: "unbounded",
      });
      assert.deepStrictEqual(signedOn, {
        "0x1": 1,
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
      // the second is not asked while the first prompt is open
      assert.strictEqual(paramsOf(provider, "eth_sendTransaction").length, 1);
      // what asks for no signature does not wait
      assert.deepStrictEqual(
        yield* Effect.flip(signer.accounts).pipe(Effect.map(tagged)),
        "SignerError Unknown",
      );
      yield* Fiber.interrupt(first);
      assert.strictEqual((yield* Fiber.join(second))._tag, "Transactions");
      assert.strictEqual(paramsOf(provider, "eth_sendTransaction").length, 2);
    }).pipe(node()),
  );
});

describe('Signer.wallet: a wallet on another chain, with "fail"', () => {
  it.effect("fails with ChainMismatch, and the wallet is asked nothing more", () =>
    Effect.gen(function* () {
      const { provider } = on(1);
      const signer = yield* over(provider, { onWrongChain: "fail" });
      const error = yield* Effect.flip(signer.submit({ ...submission, chainId: 10 }));
      assert.strictEqual(error._tag === "SignerError" && error.reason, "ChainMismatch");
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

describe("Signer.wallet: a provider that cannot be listened to", () => {
  it.effect("is asked its chain before every signature: nothing it said is kept", () =>
    Effect.gen(function* () {
      const state = on(1);
      const signer = yield* over(deaf(state.provider));
      yield* signer.submit(submission);
      // the user changes chain, and nothing says so
      state.chainId = 10;
      yield* signer.submit(submission);
      assert.deepStrictEqual(asked(state.provider), [
        "eth_chainId",
        "eth_sendTransaction",
        "eth_chainId",
        "wallet_switchEthereumChain",
        "eth_chainId",
        "eth_sendTransaction",
      ]);
    }).pipe(node()),
  );
});
