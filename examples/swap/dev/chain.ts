import { Effect } from "effect";
import { Abi, type Address, Hex, Tx } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { AnvilNode, TestSigner } from "@ethect/core/testing";
import type { Deployment, Token } from "../src/config.ts";
import * as Compiled from "./contracts.ts";

const Mintable = Abi.fromJson(Compiled.Token.abi);
const Pools = Abi.fromJson(Compiled.Pools.abi);
const Pool = Abi.fromJson(Compiled.Pool.abi);
const Weth = Abi.fromJson(Compiled.Weth.abi);

const ETHER = 10n ** 18n;

/** Deploys a contract, its constructor's arguments already encoded. */
const deploy = (bytecode: Hex.Hex, args: Hex.Hex = "0x") =>
  Effect.map(Tx.send({ data: Hex.concat(bytecode, args) }), (receipt) => receipt.contractAddress!);

/**
 * What the app needs on an empty chain: Permit2, a router, a quoter, tokens and pools with
 * something in them. Every account given holds some of each token.
 */
export const deployAll = (accounts: ReadonlyArray<Address.Address>) =>
  Effect.gen(function* () {
    yield* AnvilNode.placeMulticall3();
    const deployer = (yield* Eth.accounts()).at(-1)!;

    return yield* Effect.gen(function* () {
      const erc20 = (name: string, symbol: string, decimals: number) =>
        Effect.gen(function* () {
          const args = yield* Abi.encode(
            [Abi.string, Abi.string, Abi.uint8],
            [name, symbol, decimals],
          );
          return { symbol, decimals, address: yield* deploy(Compiled.Token.bytecode, args) };
        });

      const weth = yield* deploy(Compiled.Weth.bytecode);
      const permit2 = yield* deploy(Compiled.Permit2.bytecode);
      const pools = yield* deploy(Compiled.Pools.bytecode);
      const quoter = yield* deploy(
        Compiled.Quoter.bytecode,
        yield* Abi.encode([Abi.address], [pools]),
      );
      const router = yield* deploy(
        Compiled.UniversalRouter.bytecode,
        yield* Abi.encode([Abi.address, Abi.address, Abi.address], [pools, permit2, weth]),
      );

      const WETH: Token = { symbol: "WETH", decimals: 18, address: weth };
      const USDC: Token = yield* erc20("USD Coin", "USDC", 6);
      const DAI: Token = yield* erc20("Dai Stablecoin", "DAI", 18);
      const USDT: Token = {
        symbol: "USDT",
        decimals: 6,
        address: yield* deploy(Compiled.Tether.bytecode),
      };
      const TAX: Token = {
        symbol: "TAX",
        decimals: 18,
        address: yield* deploy(Compiled.TaxedToken.bytecode),
      };
      const LONELY: Token = yield* erc20("No pool", "LONELY", 18);

      // A pool of WETH and each token, at 2,000 dollars an ether. DAI has a second, smaller one.
      const pool = (token: Token, fee: number, ether: bigint) =>
        Effect.gen(function* () {
          yield* Pools(pools).create(weth, token.address, fee).pipe(Tx.send);
          const pair = yield* Pools(pools).getPool(weth, token.address, fee);
          const units = 2000n * ether * 10n ** BigInt(token.decimals);
          yield* Weth(weth)
            .deposit()
            .pipe(Tx.value(ether * ETHER), Tx.send);
          yield* Weth(weth)
            .transfer(pair, ether * ETHER)
            .pipe(Tx.send);
          yield* Mintable(token.address).mint(pair, units).pipe(Tx.send);
          yield* Pool(pair).sync(weth, token.address).pipe(Tx.send);
        });
      yield* pool(USDC, 500, 1000n);
      yield* pool(USDT, 3000, 1000n);
      yield* pool(DAI, 500, 500n);
      yield* pool(DAI, 10_000, 100n);
      yield* pool(TAX, 3000, 100n);

      for (const account of accounts) {
        for (const token of [USDC, USDT, DAI, TAX, LONELY]) {
          const units = 10_000n * 10n ** BigInt(token.decimals);
          yield* Mintable(token.address).mint(account, units).pipe(Tx.send);
        }
      }

      const deployment: Deployment = {
        weth,
        permit2,
        quoter,
        router,
        tokens: [
          { symbol: "ETH", decimals: 18, address: weth, native: true },
          WETH,
          USDC,
          USDT,
          DAI,
          TAX,
          LONELY,
        ],
      };
      return deployment;
    }).pipe(Tx.from(deployer), Effect.provide(TestSigner.layer({ unattended: true })));
  });
