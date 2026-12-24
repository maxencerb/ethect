import { Effect } from "effect";
import { Abi, Address, Contract, Erc20, Tx } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { deploy, deployToken, Token } from "@ethect/examples-devnet";
import { PERMIT2, QUOTER, ROUTER, TOKENS, WETH } from "../src/contracts.ts";
import * as Permit2 from "./bytecode/Permit2.ts";
import * as Pool from "./bytecode/Pool.ts";
import * as Pools from "./bytecode/Pools.ts";
import * as Quoter from "./bytecode/Quoter.ts";
import * as TaxedToken from "./bytecode/TaxedToken.ts";
import * as UniversalRouter from "./bytecode/UniversalRouter.ts";

/** Where Uniswap keeps its pools on Ethereum. */
const POOLS = Address.makeUnsafe("0x1F98431c8aD98523631AE4a59f267346ea31F984");

/** Wrapped ether: whoever sends it ether holds as much of it. */
const Ether = Contract.extend(Erc20, Abi.parse(["function deposit() payable"]));

const addressOf = (symbol: string) => TOKENS.find((token) => token.symbol === symbol)!.address;
const DAI = addressOf("DAI");

/** A pool of WETH and a token that anyone mints, at 2,000 of it an ether. */
const openPool = (token: Address.Address, decimals: number, fee: number, ether: bigint) =>
  Effect.gen(function* () {
    yield* Tx.send(Abi.fromJson(Pools.abi)(POOLS).create(WETH, token, fee));
    const pool = yield* Abi.fromJson(Pools.abi)(POOLS).getPool(WETH, token, fee);
    const wei = ether * 10n ** 18n;
    yield* Ether(WETH).deposit().pipe(Tx.value(wei), Tx.send);
    yield* Tx.send(Ether(WETH).transfer(pool, wei));
    yield* Tx.send(Token(token).mint(pool, 2000n * ether * 10n ** BigInt(decimals)));
    yield* Tx.send(Abi.fromJson(Pool.abi)(pool).sync(WETH, token));
  });

/**
 * Permit2, a quoter, a router and pools, at the addresses of Uniswap on Ethereum. DAI is there too,
 * with two pools. Every account holds 10,000 of it.
 */
export const uniswap = Effect.gen(function* () {
  yield* deploy(Permit2.creation, "0x", PERMIT2);
  yield* deploy(Pools.creation, "0x", POOLS);
  yield* deploy(Quoter.creation, yield* Abi.encode([Abi.address], [POOLS]), QUOTER);
  const args = yield* Abi.encode([Abi.address, Abi.address, Abi.address], [POOLS, PERMIT2, WETH]);
  yield* deploy(UniversalRouter.creation, args, ROUTER);

  yield* deployToken("Dai Stablecoin", "DAI", 18, DAI);
  yield* openPool(addressOf("USDC"), 6, 500, 1000n);
  yield* openPool(addressOf("USDT"), 6, 3000, 1000n);
  yield* openPool(DAI, 18, 500, 500n);
  yield* openPool(DAI, 18, 10_000, 100n);
  for (const account of yield* Eth.accounts()) {
    yield* Tx.send(Token(DAI).mint(account, 10_000n * 10n ** 18n));
  }
});

/** A token that keeps a part of every transfer, with a pool. The account holds 10,000 of it. */
export const deployTaxed = (account: Address.Address) =>
  Effect.gen(function* () {
    const { address } = yield* deploy(TaxedToken.creation);
    yield* openPool(address, 18, 3000, 100n);
    yield* Tx.send(Token(address).mint(account, 10_000n * 10n ** 18n));
    return { symbol: "TAX", decimals: 18, address };
  });
