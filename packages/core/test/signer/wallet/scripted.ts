import { Context, Deferred, Effect, Layer } from "effect";
import { Address, type Eip1193, type Hex, Signer, Transport } from "../../../src/index.ts";
import { MockProvider } from "../../../src/testing.ts";

export const alice = `0x${"a1".repeat(20)}` as Address.Address;
export const bob = `0x${"b0".repeat(20)}` as Address.Address;
export const HASH = `0x${"7e".repeat(32)}` as Hex.Hex;

/** The accounts as a request has them: every address is written in EIP-55. */
export const wire = { alice: Address.checksum(alice), bob: Address.checksum(bob) };

/** What a wallet answers a method with: the result as it is on the wire, or the error it rejects with. */
type Answer = (params: any) => Effect.Effect<unknown, unknown>;

/** Answers with a result, as the wire carries it. */
export const gives =
  (result: unknown): Answer =>
  () =>
    Effect.succeed(result);

/** Rejects with a JSON-RPC error of that code. */
export const refuses =
  (code: number, message = `refused with ${code}`): Answer =>
  () =>
    Effect.fail({ code, message });

/**
 * A wallet that answers each method as the test says, in wire values. A method
 * it is not told about is refused with 4200.
 */
export const wallet = (script: Readonly<Record<string, Answer>>): MockProvider.MockProvider =>
  MockProvider.make(Object.entries(script).map(([method, respond]) => ({ method, respond })));

/**
 * A wallet on `chainId`, which answers everything else as `script` says. Asked
 * to switch, it goes where `switching` says: by default to the chain it is
 * asked for. It says nothing of it: no `chainChanged`.
 */
export const on = (
  chainId: number,
  script: Readonly<Record<string, Answer>> = {},
  switching: (asked: number) => number = (asked) => asked,
) => {
  const state = { chainId };
  const provider = wallet({
    eth_chainId: () => Effect.sync(() => `0x${state.chainId.toString(16)}`),
    wallet_switchEthereumChain: ([{ chainId }]) =>
      Effect.sync(() => {
        state.chainId = switching(Number(chainId));
        return null;
      }),
    ...script,
  });
  return { state, provider };
};

/**
 * The same provider, with events that cannot be listened to: what a minimal
 * provider is, one that has `request` and nothing else that works.
 */
export const deaf = (provider: Eip1193.Provider): Eip1193.Provider => ({
  request: (args) => provider.request(args),
  on: () => {
    throw new Error("this provider has no events");
  },
  removeListener: () => {},
});

/**
 * What Ambire answers `wallet_getCallsStatus` with (v7.0.2, read in its source): a bare status
 * while the batch is pending. Once it is in a block, an `id` that is an object, no `chainId`, a
 * block number as a JSON number, a zero-padded `gasUsed` and no logs. Its provider is in the
 * page, and passes on the `undefined` of `bundler`.
 */
export const ambire = {
  pending: { status: 100 },
  included: (receipt: {
    readonly transactionHash: Hex.Hex;
    readonly blockHash: Hex.Hex;
    readonly blockNumber: number;
  }) => ({
    version: "2.0.0",
    atomic: true,
    status: 200,
    id: { type: "Transaction", identifier: receipt.transactionHash, bundler: undefined },
    receipts: [
      {
        blockNumber: receipt.blockNumber,
        chainId: "0x2105",
        gasUsed: "0x04ba11",
        status: "0x1",
        logs: [],
        blockHash: receipt.blockHash,
        transactionHash: receipt.transactionHash,
      },
    ],
  }),
};

/** A failure by its tag, and by the one of its reason when it has one: `SignerError Unknown`. */
export const tagged = (error: {
  readonly _tag: string;
  readonly reason?: { readonly _tag: string };
}): string => (error.reason === undefined ? error._tag : `${error._tag} ${error.reason._tag}`);

/** The methods the wallet was asked, in order. */
export const asked = (provider: MockProvider.MockProvider): ReadonlyArray<string> =>
  provider.requests.map((request) => request.method);

/** The params of the requests for `method`, in order. */
export const paramsOf = (
  provider: MockProvider.MockProvider,
  method: string,
): ReadonlyArray<unknown> =>
  provider.requests.filter((request) => request.method === method).map(({ params }) => params);

/**
 * The signer over a provider, built once and kept for as long as the scope around it: its
 * `Signer` and its `Sender` as one object, which share the wallet and how it is brought to a
 * chain. Their `accounts` are the same.
 */
export const over = (provider: Eip1193.Provider, options?: Parameters<typeof Signer.wallet>[1]) =>
  Effect.map(Layer.build(Signer.wallet(provider, options)), (context) => ({
    ...Context.get(context, Signer.Signer),
    ...Context.get(context, Signer.Sender),
  }));

/**
 * The node of the application, on `chainId`. It says its chain and the code of an account,
 * `code`, or none: `asked` counts those. A wallet signer asks the wallet the rest, and a test
 * that reaches the node dies.
 */
export const node = (chainId = 1, code: Answer = gives("0x"), asked: Array<unknown> = []) =>
  Effect.provideService(
    Transport.Transport,
    Transport.Transport.of({
      request: (method, params) => {
        if (method === "eth_chainId") return Effect.succeed(`0x${chainId.toString(16)}`);
        if (method === "eth_getCode") {
          asked.push(params);
          return code(params) as Effect.Effect<unknown, Transport.Error>;
        }
        return Effect.die(
          new Error(`The node was asked ${method}, which is the wallet's to answer`),
        );
      },
    }),
  );

/**
 * A wallet that answers `wallet_getCapabilities` with `answer` once the test unlocks it, as a
 * locked one does once its password is typed. Until then, it says nothing.
 */
export const locked = (answer: unknown) => {
  const unlocked = Deferred.makeUnsafe<void>();
  const provider = wallet({
    eth_accounts: gives([alice]),
    wallet_getCapabilities: () => Effect.as(Deferred.await(unlocked), answer),
  });
  return { provider, unlock: Deferred.succeed(unlocked, undefined) };
};

/** Lets the other fibers run until `condition` holds. Everything here is in memory. */
export const until = (condition: () => boolean) =>
  Effect.repeat(Effect.yieldNow, { until: () => condition() });

/** Lets the other fibers run for a while: long enough for anything that is not waiting to be done. */
export const settled = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, {
  discard: true,
});

/** One call, as a signer receives it. */
export const transfer = { to: bob, data: "0x" as Hex.Hex, value: 1n };

/** What a submission always has: one transfer from alice on chain 1, to be changed by a test. */
export const submission = {
  calls: [transfer],
  atomic: true,
  from: alice,
  chainId: 1,
} as const;
