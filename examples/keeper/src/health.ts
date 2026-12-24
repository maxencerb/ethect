/** The arithmetic of a liquidation, in integers as the contract does it. */

const WAD = 10n ** 18n;
const ORACLE_SCALE = 10n ** 36n;
const VIRTUAL_SHARES = 10n ** 6n;
const VIRTUAL_ASSETS = 1n;

const divUp = (a: bigint, b: bigint) => (a + b - 1n) / b;
const min = (a: bigint, b: bigint) => (a < b ? a : b);

export interface Position {
  readonly borrowShares: bigint;
  readonly collateral: bigint;
}

export interface Totals {
  readonly totalBorrowAssets: bigint;
  readonly totalBorrowShares: bigint;
}

export interface Terms {
  /** What one unit of collateral is worth in loan tokens, times 1e36. */
  readonly price: bigint;
  /** The share of the collateral that may be borrowed, times 1e18. */
  readonly lltv: bigint;
}

const debt = (shares: bigint, { totalBorrowAssets, totalBorrowShares }: Totals) =>
  divUp(shares * (totalBorrowAssets + VIRTUAL_ASSETS), totalBorrowShares + VIRTUAL_SHARES);

export const isHealthy = (position: Position, totals: Totals, { price, lltv }: Terms) =>
  position.borrowShares === 0n ||
  (((position.collateral * price) / ORACLE_SCALE) * lltv) / WAD >=
    debt(position.borrowShares, totals);

/** What a liquidator is given per loan token repaid, times 1e18: 1.15 at most. */
export const incentive = (lltv: bigint) =>
  min((115n * WAD) / 100n, (WAD * WAD) / (WAD - (((3n * WAD) / 10n) * (WAD - lltv)) / WAD));

/** One liquidation: what is asked of the contract, what it costs and what it brings. */
export interface Liquidation {
  /** One of these two is zero: the contract works the other one out. */
  readonly seizedAssets: bigint;
  readonly repaidShares: bigint;
  /** What leaves the wallet, in loan tokens. */
  readonly repaid: bigint;
  /** What the collateral is worth at the price of the oracle, less what was repaid. */
  readonly profit: bigint;
}

/**
 * The largest liquidation of a position: all of the debt, or all of the collateral when it is
 * worth less than the debt and the incentive.
 */
export const liquidation = (position: Position, totals: Totals, terms: Terms): Liquidation => {
  const { price, lltv } = terms;
  const repaid = debt(position.borrowShares, totals);
  const seized = (((repaid * incentive(lltv)) / WAD) * ORACLE_SCALE) / price;
  if (seized <= position.collateral) {
    return {
      seizedAssets: 0n,
      repaidShares: position.borrowShares,
      repaid,
      profit: (seized * price) / ORACLE_SCALE - repaid,
    };
  }
  const worth = divUp(position.collateral * price, ORACLE_SCALE);
  const cost = divUp(worth * WAD, incentive(lltv));
  return {
    seizedAssets: position.collateral,
    repaidShares: 0n,
    repaid: cost,
    profit: worth - cost,
  };
};
