import { Effect } from "effect";
import { Abi, Address, Amount, Erc20, Hash, Hex, Tx } from "@ethect/core";
import { deploy, deployToken, Token } from "@ethect/examples-devnet";
import type { Market } from "../src/morpho.ts";
import * as Morpho from "./bytecode/Morpho.ts";
import * as Oracle from "./bytecode/Oracle.ts";

/** What the keeper does not use: how a market comes to be, and how someone borrows. */
const Lending = Abi.fromJson(Morpho.abi);

/** 6 decimals for the loan, 18 for the collateral: a price of 3000 is 3000e6 for 1e18. */
export const usd = (amount: number) => BigInt(Math.round(amount * 1e6));
export const ether = (amount: number) => BigInt(Math.round(amount * 1e6)) * 10n ** 12n;
export const priceOf = (dollars: number) => usd(dollars) * 10n ** 18n;

/**
 * A market where ether borrows dollars, with a million dollars to lend, on the lending contract
 * that is given or on one of our own.
 */
export const createMarket = Effect.fn("createMarket")(function* (
  lender: Address.Address,
  existing?: Address.Address,
) {
  const morpho = existing ?? (yield* deploy(Morpho.creation)).address;
  const { address: loanToken } = yield* deployToken("USD Coin", "USDC", 6);
  const { address: collateralToken } = yield* deployToken("Wrapped Ether", "WETH", 18);
  const { address: oracle } = yield* deploy(
    Oracle.creation,
    yield* Abi.encode(Abi.uint256, priceOf(3_000)),
  );
  const params = {
    loanToken,
    collateralToken,
    oracle,
    irm: Address.zero, // no interest
    lltv: 860_000_000_000_000_000n,
  };
  const created = yield* Tx.send(Lending(morpho).createMarket(params));
  const encoded = yield* Abi.encode(
    [Abi.address, Abi.address, Abi.address, Abi.address, Abi.uint256],
    [loanToken, collateralToken, oracle, params.irm, params.lltv],
  );
  const market: Market = {
    morpho,
    id: Hash.keccak256(yield* Hex.toBytes(encoded)),
    fromBlock: created.blockNumber,
  };

  const mint = (token: Address.Address, to: Address.Address, amount: bigint) =>
    Tx.send(Token(token).mint(to, amount));

  yield* mint(loanToken, lender, usd(1_000_000));
  yield* Tx.send([
    Erc20(loanToken).approve(morpho, Amount.maxUint256),
    Lending(morpho).supply(params, usd(1_000_000), 0n, lender, "0x"),
  ]).pipe(Tx.from(lender));

  return {
    market,
    params,
    /** Gives an account dollars to repay with. */
    fund: (account: Address.Address, dollars: number) => mint(loanToken, account, usd(dollars)),
    setPrice: (dollars: number) => Tx.send(Abi.fromJson(Oracle.abi)(oracle).set(priceOf(dollars))),
    /** An account borrows dollars against ether. */
    borrow: Effect.fn("borrow")(function* (
      account: Address.Address,
      position: { readonly ether: number; readonly dollars: number },
    ) {
      const collateral = ether(position.ether);
      yield* mint(collateralToken, account, collateral);
      yield* Tx.send([
        Erc20(collateralToken).approve(morpho, Amount.maxUint256),
        Lending(morpho).supplyCollateral(params, collateral, account, "0x"),
        Lending(morpho).borrow(params, usd(position.dollars), 0n, account, account),
      ]).pipe(Tx.from(account));
    }),
  };
});

export type World = Effect.Success<ReturnType<typeof createMarket>>;
