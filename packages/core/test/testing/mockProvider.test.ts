import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { Abi, Address, Call, Eip1193, Erc20, Err, Fn } from "../../src/index.ts";
import { type Block, Eth } from "../../src/rpc.ts";
import { MockProvider } from "../../src/testing.ts";
import * as Fixtures from "../harness/fixtures.ts";

const [withHashes, inFull] = Eth.getBlockByNumber.variants;

/** A block recorded with its transactions in full, and the same with their hashes. */
const full = Schema.decodeUnknownSync(inFull.result)(
  Fixtures.exchanges("eth_getBlockByNumber").find(
    ({ name }) => name === "eth_getBlockByNumber/get-latest.io",
  )!.response.result,
)!;
const block: Block.Block = { ...full, transactions: full.transactions.map(({ hash }) => hash) };

describe("MockProvider", () => {
  it.effect("answers from typed handlers, on the wire format", () =>
    Effect.gen(function* () {
      const account = yield* Address.make("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed");
      const provider = MockProvider.make([
        MockProvider.handler(Eth.getBalance, (address, block) =>
          Effect.succeed(address === account && block === "latest" ? 7n : 0n),
        ),
        MockProvider.handler(Eth.chainId, () =>
          Effect.fail({ code: 4900, message: "Disconnected" }),
        ),
      ]);
      const run = Effect.provide(Eip1193.layer(provider));

      assert.strictEqual(yield* run(Eth.getBalance(account, "latest")), 7n);
      assert.deepStrictEqual(provider.requests, [
        // the address is written in EIP-55, and read back in any case
        {
          method: "eth_getBalance",
          params: ["0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "latest"],
        },
      ]);
      assert.strictEqual(
        yield* run(Effect.flip(Eth.chainId())).pipe(Effect.map((e) => e._tag)),
        "RpcError",
      );
      const unsupported = yield* run(Effect.flip(Eth.blockNumber()));
      assert.strictEqual(
        unsupported._tag === "RpcError" && unsupported.reason._tag,
        "UnsupportedMethod",
      );
    }),
  );

  it.effect("answers every variant of a method from one handler", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([
        MockProvider.handler(Eth.getBlockByNumber, (_block, transactions) =>
          Effect.succeed(transactions ? full : block),
        ),
      ]);
      const run = Effect.provide(Eip1193.layer(provider));
      assert.deepStrictEqual(yield* run(Eth.getBlockByNumber("latest", false)), block);
      assert.deepStrictEqual(yield* run(Eth.getBlockByNumber("latest", true)), full);
    }),
  );

  it.effect("answers each variant of a method from a handler of its own", () =>
    Effect.gen(function* () {
      const provider = MockProvider.make([
        MockProvider.handler(withHashes, () => Effect.succeed(null)),
        MockProvider.handler(inFull, () => Effect.succeed(full)),
      ]);
      const run = Effect.provide(Eip1193.layer(provider));
      assert.isNull(yield* run(Eth.getBlockByNumber("latest", false)));
      assert.deepStrictEqual(yield* run(Eth.getBlockByNumber("latest", true)), full);
      // params that are no variant's are refused as the first handler refuses them
      const refusal = yield* Effect.flip(
        Effect.tryPromise(() => provider.request({ method: "eth_getBlockByNumber", params: [] })),
      );
      assert.strictEqual((refusal.cause as MockProvider.Failure).code, -32602);
    }),
  );

  it.effect("answers a read with what the contract returns", () =>
    Effect.gen(function* () {
      const token = Erc20(Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"));
      const provider = MockProvider.make([
        MockProvider.handler(Eth.call, ({ data = "0x" }) =>
          data.startsWith(Erc20.decimals.selector)
            ? Effect.orDie(Fn.encodeOutput(Erc20.decimals, 6))
            : Effect.orDie(Fn.encodeOutput(Erc20.symbol, "USDC")),
        ),
      ]);
      const label = Effect.gen(function* () {
        const symbol = yield* token.symbol();
        return `${symbol}, ${yield* token.decimals()} decimals`;
      }).pipe(Call.unbatched, Effect.provide(Eip1193.layer(provider)));
      assert.strictEqual(yield* label, "USDC, 6 decimals");
      assert.lengthOf(provider.requests, 2);
    }),
  );

  it.effect("reverts with an error of the contract, which the read fails with", () =>
    Effect.gen(function* () {
      class Paused extends Err.make("EnforcedPause", {}) {}
      const rate = Fn.view()("rate", { inputs: [], output: Abi.uint256, errors: [Paused] });
      const provider = MockProvider.make([
        MockProvider.handler(Eth.call, () =>
          Effect.gen(function* () {
            const data = yield* Effect.orDie(Err.encode(new Paused({})));
            return yield* Effect.fail({ code: 3, message: "execution reverted", data });
          }),
        ),
      ]);
      const failure = yield* rate()
        .at(Address.zero)
        .pipe(Effect.flip, Effect.provide(Eip1193.layer(provider)));
      assert.instanceOf(failure, Paused);
    }),
  );
});
