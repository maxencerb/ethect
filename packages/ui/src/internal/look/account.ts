import type { Address, Wallets } from "@ethect/core";
import type { Profile, State } from "../data.ts";
import { heldOf } from "../reading.ts";
import { walletOf } from "./wallets.ts";

/** The account that is shown, and all that is known of it. */
export interface Account {
  readonly address: Address.Address;
  readonly chainId: number;
  readonly wallet: Wallets.Info;
  /** It is of the last visit: the wallet has not said yet that it is still so. */
  readonly isUnsure: boolean;
  /** The page is inside the wallet: there is no other one to change to. */
  readonly isHost: boolean;
  /** The wallet gave others too. The active one is chosen there. */
  readonly hasOthers: boolean;
  readonly profile: Profile | undefined;
}

/** The account that is shown, if there is one. It stays until the wallet that takes its place says yes. */
export const accountOf = ({ connection, profile, wallets }: State): Account | undefined => {
  const held = heldOf(connection);
  if (held === undefined) return undefined;
  const [address, ...others] = held.accounts;
  return address === undefined
    ? undefined
    : {
        address,
        chainId: held.chainId,
        wallet: walletOf(wallets, held.wallet),
        isUnsure: held._tag === "Reconnecting",
        isHost: held.host === true,
        hasOthers: others.length > 0,
        // The one of the account before may still be there.
        profile: profile?.address === address ? profile : undefined,
      };
};

/** The same, on a network of the app: nothing is read of it on the others. */
export const readOf = (state: State): Account | undefined => {
  const account = accountOf(state);
  return state.networks.some(({ id }) => id === account?.chainId) ? account : undefined;
};
