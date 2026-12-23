import { Address, Erc4626, Ev } from "@ethect/core";

/** A contract to follow: a token, or a vault, which is the token of its own shares too. */
export interface Source {
  /** The id of its chain. */
  readonly chainId: number;
  readonly address: Address.Address;
  /** The block it was deployed in: there is nothing to read before it. */
  readonly fromBlock: bigint;
}

/** What is saved of a contract. A token writes `Transfer` alone, a vault all three. */
export const events = [Erc4626.Transfer, Erc4626.Deposit, Erc4626.Withdraw] as const;

/** A range of blocks, and what the contract wrote in it. */
export type Page = Ev.Page<typeof events>;

/** A source as a person reads it in a log. */
export const label = (source: Source) =>
  `${Address.checksum(source.address)} on chain ${source.chainId}`;
