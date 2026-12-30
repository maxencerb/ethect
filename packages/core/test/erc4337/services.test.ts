import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Predicate, Redacted, Result } from "effect";
import { anvil } from "../../src/chains.ts";
import { Bundler, EntryPoint, Paymaster, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import { type Eip1193, Signer, Transport } from "../../src/index.ts";
import { BundlerRpc } from "../../src/rpc.ts";
import { accounts } from "../crypto/keys.ts";
import { assertSealed, marker, observed } from "../harness/leaks.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { sentTo } from "./kit.ts";
import { operation } from "./operations.ts";

type Answers = { readonly [method: string]: unknown };

/** What a server that lacks a method says. */
const lacking = (method: string) => ({ code: -32601, message: `No method ${method}` });

/** A server that answers a few methods. An answer that has a `code` is an error. */
const server = (answers: Answers) => {
  const asked: Array<string> = [];
  const provider: Eip1193.Provider = {
    request: async ({ method }) => {
      asked.push(method);
      const answer = method in answers ? answers[method] : lacking(method);
      if (Predicate.hasProperty(answer, "code")) throw answer;
      return answer;
    },
    on: () => {},
    removeListener: () => {},
  };
  return { asked, chain: anvil.pipe(Transport.eip1193(provider)) };
};

const fee = (max: string, tip: string) => ({ maxFeePerGas: max, maxPriorityFeePerGas: tip });
const ALTO = { slow: fee("0x1", "0x1"), standard: fee("0x2", "0x1"), fast: fee("0x9", "0x3") };
const RUNDLER = { priorityFee: "0x1", baseFee: "0x1", suggested: fee("0x8", "0x2") };
const on = { eth_chainId: "0x7a69" };

/** A node before London: one price. */
const Node = () => {
  const { asked, chain } = server({
    ...on,
    eth_gasPrice: "0x64",
    eth_getBlockByNumber: null,
  });
  return { asked, layer: Transport.layer(chain) };
};

describe("Bundler: the fees", () => {
  /** What a bundler is asked for the fees of two operations. */
  const twice = (answers: Answers, options?: Bundler.Options) =>
    Effect.gen(function* () {
      const { asked, chain } = server({ ...on, ...answers });
      const node = Node();
      const [first, second] = yield* Effect.gen(function* () {
        const { fees } = yield* Bundler.Bundler;
        return [yield* Effect.result(fees), yield* Effect.result(fees)] as const;
      }).pipe(Effect.provide([Bundler.layer(chain, options), node.layer]));
      const read = Result.isSuccess(second)
        ? [second.success.maxFeePerGas, second.success.maxPriorityFeePerGas]
        : second.failure._tag;
      assert.strictEqual(first._tag, second._tag);
      // the provider is asked its chain with every request
      return {
        read,
        asked: asked.filter((method) => method !== "eth_chainId"),
        node: node.asked,
      };
    });

  const pimlico = "pimlico_getUserOperationGasPrice";
  const rundler = "rundler_getUserOperationGasPrice";

  it.effect("are those of Alto, then those of Rundler", () =>
    Effect.gen(function* () {
      const alto = yield* twice({ [pimlico]: ALTO });
      assert.deepStrictEqual(
        [alto.read, alto.asked],
        [
          [9n, 3n],
          [pimlico, pimlico],
        ],
      );
      // the method it lacks is not asked twice
      const other = yield* twice({ [rundler]: RUNDLER });
      assert.deepStrictEqual(
        [other.read, other.asked],
        [
          [8n, 2n],
          [pimlico, rundler, rundler],
        ],
      );
    }),
  );

  it.effect("are those of the node for a bundler that has neither", () =>
    Effect.gen(function* () {
      const { read, asked, node } = yield* twice({});
      assert.deepStrictEqual(
        [read, asked],
        [
          [100n, 100n],
          [pimlico, rundler],
        ],
      );
      assert.include(node, "eth_gasPrice");
    }),
  );

  it.effect("are not guessed when the bundler is only busy", () =>
    Effect.gen(function* () {
      const { read, asked } = yield* twice({ [pimlico]: { code: -32005, message: "Slow down" } });
      assert.strictEqual(read, "RpcError");
      assert.isFalse(asked.includes(rundler));
    }),
  );

  it.effect("are the ones a program chose", () =>
    Effect.gen(function* () {
      const { asked } = yield* twice({ [pimlico]: ALTO }, { fees: Bundler.nodeFees });
      assert.deepStrictEqual(asked, []);
    }),
  );
});

describe("A service on another chain", () => {
  it.effect("is not used: every request fails", () =>
    Effect.gen(function* () {
      const { chain } = server({ eth_chainId: "0x1" });
      const errors = [
        yield* Bundler.ask(BundlerRpc.supportedEntryPoints()).pipe(
          Effect.flip,
          Effect.provide(Bundler.layer(chain)),
        ),
        yield* Effect.flatMap(Paymaster.Paymaster, ({ stub }) =>
          stub({
            operation,
            entryPoint: { version: "0.7", address: operation.sender },
            chainId: anvil.id,
          }),
        ).pipe(Effect.flip, Effect.provide(Paymaster.layer(chain))),
      ];
      for (const error of errors) {
        assert.strictEqual(error._tag === "TransportError" && error.reason._tag, "WrongChain");
      }
    }),
  );

  it.effect("nor is a bundler that is not on the chain of the node", () =>
    Effect.gen(function* () {
      const { chain } = server(on);
      const Around = Layer.mergeAll(
        Bundler.layer(chain),
        Signer.privateKey(Redacted.make(accounts[0]!.hex)),
        Layer.succeed(Transport.Transport)({ request: () => Effect.succeed("0x1") }),
      );
      const errors = yield* Effect.all([
        Effect.flip(Effect.provide(Signer.address, SmartAccount.signer(SmartAccount.coinbase()))),
        Effect.flatMap(SmartAccount.coinbase(), (account) =>
          Effect.flip(UserOperation.prepare(account, [{ to: account.address }])),
        ),
      ]).pipe(Effect.provide(Around));
      for (const error of errors) {
        assert.deepStrictEqual(error._tag === "SignerError" && [error.reason._tag, error.message], [
          "ChainMismatch",
          "The node is on chain 1, and the bundler is on chain 31337",
        ]);
      }
    }),
  );
});

describe("Paymaster: what a service answers", () => {
  it.effect("is read for the fields of the paymaster, and for nothing else of the operation", () =>
    Effect.gen(function* () {
      const { signature: _, ...unsigned } = operation;
      const paymaster = operation.paymaster!;
      const paymasterData = operation.paymasterData!;
      const others = { sender: paymaster, callData: "0x", nonce: "0x0", maxFeePerGas: "0xffff" };
      const answer = { paymaster, paymasterData, ...others };
      const { chain } = server({
        ...on,
        pm_getPaymasterStubData: { ...answer, isFinal: false },
        pm_getPaymasterData: answer,
      });
      const request = { operation: unsigned, entryPoint: EntryPoint.v08, chainId: 31337 };
      yield* Effect.gen(function* () {
        const { data, stub } = yield* Paymaster.Paymaster;
        assert.deepStrictEqual(yield* stub(request), { paymaster, paymasterData, isFinal: false });
        assert.deepStrictEqual(yield* data(request), { paymaster, paymasterData });
      }).pipe(Effect.provide(Paymaster.layer(chain)));
    }),
  );
});

describe("What stays secret", () => {
  const url = Redacted.make(`http://${marker}.bundler.test/v2/${marker}?apikey=${marker}`);
  /** A server that fails every call but the first, and repeats its URL as servers do. */
  const Failing = MockHttp.make((body: any) =>
    Effect.succeed(
      body.method === "eth_chainId"
        ? MockHttp.json(MockHttp.result(body, "0x7a69"))
        : MockHttp.json(MockHttp.error(body, -32000, `Unknown key ${marker}`)),
    ),
  ).layer;

  it.effect("the URL of a bundler, in the warning about an operation it may have taken", () =>
    Effect.gen(function* () {
      const entryPoint = { version: "0.7", address: operation.sender } as const;
      const sending = Effect.andThen(
        sentTo(entryPoint, operation),
        Effect.fail(new Error("The end")),
      );
      const seen = yield* observed(sending).pipe(
        Effect.provide(Bundler.layer(anvil.pipe(Transport.http(url))).pipe(Layer.provide(Failing))),
        Effect.provide(Transport.layer(anvil.pipe(Transport.http(url)))),
        Effect.provide(Failing),
      );
      assert.include(seen.logs, "Nobody can say whether the operation");
      assertSealed(seen);
    }),
  );

  it.effect("the URL of a paymaster service", () =>
    Effect.gen(function* () {
      const seen = yield* observed(
        Effect.flatMap(Paymaster.Paymaster, ({ stub }) =>
          stub({
            operation,
            entryPoint: { version: "0.7", address: operation.sender },
            chainId: anvil.id,
          }),
        ),
      ).pipe(
        Effect.provide(
          Paymaster.layer(anvil.pipe(Transport.http(url))).pipe(Layer.provide(Failing)),
        ),
      );
      assertSealed(seen);
    }),
  );
});
