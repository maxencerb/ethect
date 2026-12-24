import { Effect } from "effect";
import { type Address, Call, Erc20 } from "@ethect/core";
import { USDC, Vault, VAULT } from "./contracts.ts";

/** What an account has, in units of USDC. */
export interface Position {
  /** In the account, and not in the vault. */
  readonly wallet: bigint;
  /** What its shares of the vault are worth, and how many they are. */
  readonly deposited: bigint;
  readonly shares: bigint;
}

export const positionOf = (account: Address.Address) =>
  Effect.gen(function* () {
    const { wallet, shares } = yield* Call.all({
      wallet: Erc20(USDC).balanceOf(account),
      shares: Vault(VAULT).balanceOf(account),
    });
    const deposited = yield* Vault(VAULT).convertToAssets(shares);
    return { wallet, deposited, shares } satisfies Position;
  });
