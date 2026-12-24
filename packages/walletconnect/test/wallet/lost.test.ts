/**
 * A transaction whose first answer is lost, and that is in a block when its node is asked again. The
 * node then says that the account cannot pay: it has paid. An app that reads so has its user pay again.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Redacted, Result } from "effect";
import { TestClock } from "effect/testing";
import * as Address from "@ethect/core/Address";
import * as RpcError from "@ethect/core/RpcError";
import * as Signer from "@ethect/core/Signer";
import * as Transport from "@ethect/core/Transport";
import { TransportError } from "@ethect/core/TransportError";
import { base, mainnet } from "@ethect/core/chains";
import { Wallet } from "../../src/wallet.ts";
import * as Phone from "../harness/phone.ts";

const key = Redacted.make(`0x${"11".repeat(32)}`);
const payer = Address.makeUnsafe("0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a");

const said = (message: string) => RpcError.fromWire({ code: -32000, message });
const poor = said("insufficient funds for gas * price + value: have 300 want 700");

const hash = (digit: string) => `0x${digit.repeat(64)}`;
const block = {
  number: "0x1",
  hash: hash("1"),
  parentHash: hash("1"),
  nonce: "0x0000000000000000",
  sha3Uncles: hash("1"),
  logsBloom: `0x${"00".repeat(256)}`,
  transactionsRoot: hash("1"),
  stateRoot: hash("1"),
  receiptsRoot: hash("1"),
  miner: Phone.bob,
  difficulty: "0x0",
  extraData: "0x",
  size: "0x1",
  gasLimit: "0x1c9c380",
  gasUsed: "0x0",
  timestamp: "0x1",
  transactions: [],
  uncles: [],
  mixHash: hash("1"),
  baseFeePerGas: "0x7",
};

/** A node that mines what it is sent and whose answer is lost, then says `after` to each other try. */
const node = (after: ReadonlyArray<RpcError.RpcError>) => {
  let sends = 0;
  const answers: Record<string, () => unknown> = {
    eth_chainId: () => "0x1",
    eth_getTransactionCount: () => (sends === 0 ? "0x0" : "0x1"),
    eth_estimateGas: () => "0x5208",
    eth_getBalance: () => "0xde0b6b3a7640000",
    eth_gasPrice: () => "0x8",
    eth_maxPriorityFeePerGas: () => "0x1",
    eth_getBlockByNumber: () => block,
    // it is a block behind the one that has the transaction
    eth_getTransactionByHash: () => null,
    eth_getTransactionReceipt: () => null,
    eth_sendRawTransaction: () => {
      sends += 1;
      return sends === 1
        ? new TransportError({ reason: { _tag: "Unreachable" } as never, message: "no answer" })
        : after[Math.min(sends - 2, after.length - 1)];
    },
  };
  const layer = Transport.fromLayer(
    Layer.succeed(Transport.Transport)({
      request: (method) =>
        Effect.suspend(() => {
          const answer = answers[method]?.() ?? null;
          return answer instanceof RpcError.RpcError || answer instanceof TransportError
            ? Effect.fail(answer)
            : Effect.succeed(answer);
        }),
    }),
  );
  return { sends: () => sends, chains: Transport.chains([mainnet.pipe(layer), base.pipe(layer)]) };
};

/** An app, and the wallet of a key over such a node. */
const paying = Effect.fnUntraced(function* (after: ReadonlyArray<RpcError.RpcError>) {
  const { chains, sends } = node(after);
  const { app, wallet } = yield* Phone.reached({ accounts: [payer] });
  yield* Wallet.run({ onProposal: ({ reject }) => reject, onRequest: Wallet.answer }).pipe(
    Effect.provide([
      Signer.privateKey(key).pipe(Layer.provide(chains)),
      chains,
      Layer.succeed(Wallet.Wallet)(wallet),
    ]),
    Effect.forkScoped,
  );
  /** What the app is told, however long it takes. */
  const told = Effect.fnUntraced(function* (method: string, params: unknown) {
    const asking = yield* Effect.forkChild(Effect.result(yield* app.ask(method, params)));
    while (asking.pollUnsafe() === undefined) {
      yield* TestClock.adjust("1 second");
      yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 1)));
    }
    return yield* Fiber.join(asking);
  });
  return { sends, told };
});

/** Whether an app reads that nothing was sent. Its hash says that it was, and so do these words. */
const isDenied = (told: Result.Result<unknown, { readonly message: string }>) =>
  Result.isFailure(told) && !told.failure.message.includes("It may have been sent");

describe("a transaction that is in a block, and whose answer was lost", () => {
  const call = { to: Phone.bob, value: "0x9b6e64a8ec60000" };
  for (const [what, after] of [
    ["the account cannot pay", [poor]],
    ["its nonce is used, then that the account cannot pay", [said("nonce too low"), poor]],
  ] as const) {
    it.effect(`is not denied, though a node says that ${what}`, () =>
      Effect.gen(function* () {
        const { sends, told } = yield* paying(after);
        assert.isFalse(isDenied(yield* told("eth_sendTransaction", [{ from: payer, ...call }])));
        assert.isAbove(sends(), 1);
      }),
    );

    it.effect(`keeps the id of its batch, though a node says that ${what}`, () =>
      Effect.gen(function* () {
        const { told } = yield* paying(after);
        const batch = [{ id: "0x77", calls: [call] }];
        assert.isFalse(isDenied(yield* told("wallet_sendCalls", batch)));
        // the same batch again would pay twice
        const again = yield* told("wallet_sendCalls", batch);
        assert.strictEqual(Result.isFailure(again) ? again.failure.code : undefined, 5720);
      }),
    );
  }
});
