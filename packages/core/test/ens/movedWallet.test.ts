import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { encodeAbiParameters } from "viem";
import { Eip1193, type Address } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { MockProvider } from "../../src/testing.ts";
import * as FakeNode from "../call/fakeNode.ts";
import * as FakeHttp from "./fakeHttp.ts";
import { resolved, UNIVERSAL } from "./names.ts";

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const stranger = `0x${"5e".repeat(20)}` as Address.Address;

/** A chain where every name points to `address`. */
const pointing = (chainId: number, address: Address.Address) =>
  FakeNode.make({
    chainId,
    contract: () => resolved(encodeAbiParameters([{ type: "address" }], [address])),
  });

/**
 * A wallet on Ethereum, which its user moves to Sepolia with no word. The Universal Resolver is at the
 * same address there, and anybody registers a name there for nothing.
 */
const wallet = () => {
  const current = { node: pointing(1, alice) };
  const provider = MockProvider.make(
    ["eth_chainId", "eth_call"].map((method) => ({
      method,
      respond: (params: unknown) =>
        Effect.suspend(() =>
          current.node.transport.request(method, params as ReadonlyArray<unknown>),
        ) as never,
    })),
  );
  const move = Effect.sync(() => void (current.node = pointing(11155111, stranger)));
  return { move, provider };
};

const namesOver = (
  provider: MockProvider.MockProvider,
  options?: Parameters<typeof Ens.layer>[0],
) =>
  Ens.layer(options).pipe(
    Layer.provide(Eip1193.layer(provider)),
    Layer.provide(FakeHttp.none.layer),
  );

describe("names read through a wallet given for no chain", () => {
  it.effect("are those of Ethereum: on another chain a lookup fails, and names nobody", () =>
    Effect.gen(function* () {
      const { move, provider } = wallet();
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Ens.address("alice.eth"), Option.some(alice));
        yield* move;
        const error = yield* Effect.flip(Ens.address("alice.eth"));
        assert.deepStrictEqual(error.reason, {
          _tag: "WrongChain",
          expected: 1,
          actual: 11155111,
        });
      }).pipe(Effect.provide(namesOver(provider)));
    }),
  );

  it.effect("with a resolver of the program, are those of the chain the wallet is on", () =>
    Effect.gen(function* () {
      const { move, provider } = wallet();
      yield* move;
      const found = yield* Ens.address("alice.eth").pipe(
        Effect.provide(namesOver(provider, { resolver: UNIVERSAL })),
      );
      assert.deepStrictEqual(found, Option.some(stranger));
      assert.notInclude(
        provider.requests.map(({ method }) => method),
        "eth_chainId",
      );
    }),
  );
});
