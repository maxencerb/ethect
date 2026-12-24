import { Abi, Address, Erc20, Hash, Hex, Tx } from "@ethect/core";
import { Effect } from "effect";
import type { Market } from "../src/morpho.ts";
import * as bytecode from "./bytecode.ts";

/** What the keeper does not use: how a market comes to be, and how someone borrows. */
const Lending = Abi.parse([
  "struct MarketParams { address loanToken; address collateralToken; address oracle; address irm; uint256 lltv; }",
  "function createMarket(MarketParams marketParams)",
  "function supply(MarketParams marketParams, uint256 assets, uint256 shares, address onBehalf, bytes data) returns (uint256 assetsSupplied, uint256 sharesSupplied)",
  "function supplyCollateral(MarketParams marketParams, uint256 assets, address onBehalf, bytes data)",
  "function borrow(MarketParams marketParams, uint256 assets, uint256 shares, address onBehalf, address receiver) returns (uint256 assetsBorrowed, uint256 sharesBorrowed)",
]);
const Mintable = Abi.parse(["function mint(address to, uint256 value)"]);
const Settable = Abi.parse(["function set(uint256 price)"]);

const MAX = 2n ** 256n - 1n;

/** 6 decimals for the loan, 18 for the collateral: a price of 3000 is 3000e6 for 1e18. */
export const usd = (amount: number) => BigInt(Math.round(amount * 1e6));
export const ether = (amount: number) => BigInt(Math.round(amount * 1e6)) * 10n ** 12n;
export const priceOf = (dollars: number) => usd(dollars) * 10n ** 18n;

const deploy = Effect.fn("deploy")(function* (creation: Hex.Hex, args: Hex.Hex = "0x") {
  const receipt = yield* Tx.send({ data: `${creation}${args.slice(2)}` });
  return receipt.contractAddress!;
});

const deployToken = (name: string, symbol: string, decimals: number) =>
  Abi.encode([Abi.string, Abi.string, Abi.uint8], [name, symbol, decimals]).pipe(
    Effect.flatMap((args) => deploy(bytecode.Token, args)),
  );

/**
 * A market where ether borrows dollars, with a million dollars to lend, on the lending contract
 * that is given or on one of our own.
 */
export const createMarket = Effect.fn("createMarket")(function* (
  lender: Address.Address,
  existing?: Address.Address,
) {
  const morpho = existing ?? (yield* deploy(bytecode.Morpho));
  const loanToken = yield* deployToken("USD Coin", "USDC", 6);
  const collateralToken = yield* deployToken("Wrapped Ether", "WETH", 18);
  const oracle = yield* deploy(bytecode.Oracle, yield* Abi.encode(Abi.uint256, priceOf(3_000)));
  const params = {
    loanToken,
    collateralToken,
    oracle,
    irm: Address.zero, // no interest
    lltv: 860_000_000_000_000_000n,
  };
  const created = yield* Lending(morpho).createMarket(params).pipe(Tx.send);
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
    Mintable(token).mint(to, amount).pipe(Tx.send);

  yield* mint(loanToken, lender, usd(1_000_000));
  yield* Erc20(loanToken).approve(morpho, MAX).pipe(Tx.send, Tx.from(lender));
  yield* Lending(morpho)
    .supply(params, usd(1_000_000), 0n, lender, "0x")
    .pipe(Tx.send, Tx.from(lender));

  return {
    market,
    params,
    /** Gives an account dollars to repay with. */
    fund: (account: Address.Address, dollars: number) => mint(loanToken, account, usd(dollars)),
    setPrice: (dollars: number) => Settable(oracle).set(priceOf(dollars)).pipe(Tx.send),
    /** An account borrows dollars against ether. */
    borrow: Effect.fn("borrow")(function* (
      account: Address.Address,
      position: { readonly ether: number; readonly dollars: number },
    ) {
      const collateral = ether(position.ether);
      yield* mint(collateralToken, account, collateral);
      yield* Tx.send([
        Erc20(collateralToken).approve(morpho, MAX),
        Lending(morpho).supplyCollateral(params, collateral, account, "0x"),
        Lending(morpho).borrow(params, usd(position.dollars), 0n, account, account),
      ]).pipe(Tx.from(account));
    }),
  };
});

export type World = Effect.Success<ReturnType<typeof createMarket>>;
