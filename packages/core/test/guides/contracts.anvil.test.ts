import { assert } from "@effect/vitest";
import { Effect, Result } from "effect";
import { Address, type Call, type Hex, Transport, TransportError } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { programs } from "../harness/page.ts";
import { sendNow } from "../tx/kit.ts";

// The files of `guides/contracts`, taken from the page. What surrounds them is what the page finds
// on mainnet: Multicall3, and three tokens at the addresses it names.

interface Guide {
  readonly balances: (
    owner: Address.Address,
  ) => Effect.Effect<unknown, unknown, Call.Reader | Transport.Transport>;
  readonly redeemable: (
    owner: Address.Address,
    vaults: ReadonlyArray<Address.Address>,
  ) => Effect.Effect<ReadonlyArray<bigint>, unknown, Call.Reader | Transport.Transport>;
  readonly known: (
    owner: Address.Address,
    tokens: ReadonlyArray<Address.Address>,
  ) => Effect.Effect<
    ReadonlyArray<Result.Result<bigint, { readonly _tag: string }>>,
    { readonly _tag: string },
    Call.Reader | Transport.Transport
  >;
}

const OWNER = Address.makeUnsafe("0x0000000000000000000000000000000000001000");

/** A vault whose share is worth two units: `balanceOf` is its first word, for anybody. */
const doubling = "0x5f3560e01c6370a082311460195760043580015f5260205ff35b5f545f5260205ff3";
const word = (value: bigint): Hex.Hex => `0x${value.toString(16).padStart(64, "0")}`;

anvil("guides/contracts", (it) => {
  it.effect("balances.ts: each balance under its name, in one eth_call", () =>
    Effect.gen(function* () {
      const { balances } = yield* programs<Guide>("guides/contracts", ["tokens.ts", "balances.ts"]);
      yield* AnvilNode.placeMulticall3();
      const [alice] = yield* Eth.accounts();
      const code = yield* Eth.getCode(yield* deploy(TokenCode));
      const tokens: ReadonlyArray<readonly [string, bigint]> = [
        ["0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", 1n],
        ["0xdAC17F958D2ee523a2206206994597C13D831ec7", 2n],
        ["0x6B175474E89094C44Da98b954EedeAC495271d0F", 3n],
      ];
      for (const [address, units] of tokens) {
        const token = Address.makeUnsafe(address);
        yield* Anvil.setCode(token, code);
        yield* sendNow(alice!, Token(token).mint(OWNER, units));
      }
      const counting = Counting.make();
      const read = yield* balances(OWNER).pipe(counting.provide);
      assert.deepStrictEqual(read, { usdc: 1n, usdt: 2n, dai: 3n });
      assert.strictEqual(counting.count("eth_call"), 1);
    }),
  );

  it.effect("vaults.ts: the shares in one eth_call, then the amounts in another", () =>
    Effect.gen(function* () {
      const { redeemable } = yield* programs<Guide>("guides/contracts", ["vaults.ts"]);
      yield* AnvilNode.placeMulticall3();
      const vaults = ["3001", "3002", "3003"].map((end) =>
        Address.makeUnsafe(`0x${end.padStart(40, "0")}`),
      );
      for (const [i, shares] of [5n, 0n, 7n].entries()) {
        yield* Anvil.setCode(vaults[i]!, doubling);
        yield* Anvil.setStorageAt(vaults[i]!, word(0n), word(shares));
      }
      const counting = Counting.make();
      const read = yield* redeemable(OWNER, vaults).pipe(counting.provide);
      assert.deepStrictEqual(read, [10n, 0n, 14n]);
      assert.strictEqual(counting.count("eth_call"), 2);
    }),
  );

  it.effect("known.ts: no token is a failure in its place, and a node that is away fails all", () =>
    Effect.gen(function* () {
      const { known } = yield* programs<Guide>("guides/contracts", ["known.ts"]);
      yield* AnvilNode.placeMulticall3();
      const [alice] = yield* Eth.accounts();
      const token = yield* deploy(TokenCode);
      yield* sendNow(alice!, Token(token).mint(OWNER, 9n));
      const nobody = Address.makeUnsafe("0x0000000000000000000000000000000000002000");

      const rows = yield* known(OWNER, [token, nobody]);
      assert.deepStrictEqual(
        rows.map(Result.match({ onSuccess: String, onFailure: ({ _tag }) => _tag })),
        ["9", "AbiError"],
      );

      const away = Effect.updateService(Transport.Transport, () =>
        Transport.Transport.of({
          request: () =>
            Effect.fail(
              new TransportError.TransportError({
                reason: { _tag: "Unreachable" },
                message: "The node is away",
              }),
            ),
        }),
      );
      const failure = yield* Effect.flip(known(OWNER, [token, nobody]).pipe(away));
      assert.strictEqual(failure._tag, "TransportError");
    }),
  );
});
