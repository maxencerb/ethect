import { Effect } from "effect";
import { type Address, Call, Erc20 } from "@ethect/core";
import { Morpho, RateModel, Vault, VAULTS } from "./contracts.ts";

export interface VaultInfo {
  readonly address: Address.Address;
  readonly name: string;
  readonly asset: Address.Address;
  readonly symbol: string;
  readonly decimals: number;
  readonly totalAssets: bigint;
}

const together = { concurrency: "unbounded" } as const;

/** The vaults of the page, and what each holds. */
export const vaults = Effect.forEach(
  VAULTS,
  (address) =>
    Effect.gen(function* () {
      const { name, asset, totalAssets } = yield* Call.all({
        name: Vault(address).name(),
        asset: Vault(address).asset(),
        totalAssets: Vault(address).totalAssets(),
      });
      const { symbol, decimals } = yield* Call.all({
        symbol: Erc20(asset).symbol(),
        decimals: Erc20(asset).decimals(),
      });
      return { address, name, asset, symbol, decimals, totalAssets };
    }),
  together,
);

/** What an account has to do with a vault, in units of its token. */
export interface Position {
  /** What the account holds of the token, and can deposit. */
  readonly wallet: bigint;
  /** What its shares are worth, and how many they are. */
  readonly deposited: bigint;
  readonly shares: bigint;
}

/** The position of an account in each vault, by the address of the vault. None with no account. */
export const positions = (account: Address.Address | undefined) =>
  Effect.map(
    Effect.forEach(
      account === undefined ? [] : VAULTS,
      (address) =>
        Effect.gen(function* () {
          const asset = yield* Vault(address).asset();
          const { wallet, shares } = yield* Call.all({
            wallet: Erc20(asset).balanceOf(account!),
            shares: Vault(address).balanceOf(account!),
          });
          const deposited = yield* Vault(address).convertToAssets(shares);
          return [address, { wallet, deposited, shares }] as const;
        }),
      together,
    ),
    (entries): ReadonlyMap<Address.Address, Position> => new Map(entries),
  );

const WAD = 1e18;
const YEAR = 365 * 24 * 60 * 60;

/** What the markets of a vault pay a year, by what it lends to each, less the fee of the vault. */
const apyOf = (address: Address.Address) =>
  Effect.gen(function* () {
    const vault = Vault(address);
    const { morpho, fee, length, totalAssets } = yield* Call.all({
      morpho: vault.MORPHO(),
      fee: vault.fee(),
      length: vault.withdrawQueueLength(),
      totalAssets: vault.totalAssets(),
    });
    if (totalAssets === 0n) return 0;
    const ids = yield* Call.all(
      Array.from({ length: Number(length) }, (_, index) => vault.withdrawQueue(BigInt(index))),
    );
    const earned = yield* Effect.forEach(
      ids,
      (id) =>
        Effect.gen(function* () {
          const { params, market, position } = yield* Call.all({
            params: Morpho(morpho).idToMarketParams(id),
            market: Morpho(morpho).market(id),
            position: Morpho(morpho).position(id, address),
          });
          // A market with no rate model, or nothing borrowed, pays nothing.
          if (market.totalBorrowAssets === 0n || BigInt(params.irm) === 0n) return 0;
          const rate = yield* RateModel(params.irm).borrowRateView(params, market);
          const borrowed = Number(market.totalBorrowAssets) / Number(market.totalSupplyAssets);
          const perSecond = (Number(rate) / WAD) * borrowed * (1 - Number(market.fee) / WAD);
          const lent =
            (Number(position.supplyShares) * Number(market.totalSupplyAssets)) /
            Number(market.totalSupplyShares);
          return lent * Math.expm1(perSecond * YEAR);
        }),
      together,
    );
    const total = earned.reduce((sum, each) => sum + each, 0);
    return (total / Number(totalAssets)) * (1 - Number(fee) / WAD);
  });

/** The yearly rate of each vault, by its address: `0.05` is 5%. */
export const apys = Effect.map(
  Effect.forEach(
    VAULTS,
    (address) => Effect.map(apyOf(address), (apy) => [address, apy] as const),
    together,
  ),
  (entries): ReadonlyMap<Address.Address, number> => new Map(entries),
);
