/** What is shown of an account, of a network and of a wallet, in words: with no look. */
import type { Address, Wallets } from "@ethect/core";
import type { Query } from "effect/ui";
import { type GetBalance, weiOf } from "../balances.ts";
import type { Device, State } from "../data.ts";
import type { Texts } from "../text/language.ts";
import { amount, inShort } from "../text/numbers.ts";
import { accountOf } from "./account.ts";
import { hasLeft, labelled } from "./chain.ts";
import { addressOf } from "./icons.ts";
import { landscape } from "./landscape.ts";
import { isUnclear, lookOf, nameOf, storeOf, type Tag, tagOf, textOf } from "./wallets.ts";

/** A network, as the app calls it. */
export interface ShownNetwork {
  readonly id: number;
  readonly name: string;
  readonly icon?: string;
  /** A picture for one that has no icon, or whose icon does not load: the first letter of its name. */
  readonly instead: string;
  /** Nothing on it is worth money. */
  readonly isTest: boolean;
  /** The wallet is on it. */
  readonly isCurrent: boolean;
  /** The app does not have it. */
  readonly isUnsupported: boolean;
}

/** The account that is connected. */
export interface ShownAccount {
  readonly address: Address.Address;
  /** `0xf39F…2266` */
  readonly short: string;
  /** Its ENS name, or what `profile` says. */
  readonly name?: string;
  /** The picture that `profile` says. */
  readonly picture?: string;
  /** The landscape that is drawn from its address, for one with no picture, or whose picture does not load. */
  readonly landscape: string;
  readonly wallet: { readonly id: string; readonly name: string; readonly icon?: string };
  readonly network: ShownNetwork;
  /** It is of the last visit: the wallet has not said yet that it is still so. */
  readonly isUnsure: boolean;
  /** The wallet gave others too. The active one is chosen there. */
  readonly hasOthers: boolean;
  /** The page is inside the wallet: there is no other one to change to. */
  readonly isHost: boolean;
  /** Its page on the explorer of the network. */
  readonly explorer?: string;
}

/** What an account has. */
export interface ShownBalance {
  /** `"Known"`, or why there is no amount. A later version may have others. */
  readonly _tag: "Known" | "Reading" | "Unread" | (string & {});
  /** The amount, written for its reader: `1.25 ETH`. Else the words that take its place. */
  readonly text: string;
  readonly wei?: bigint;
}

/** A wallet to pick, or to get. */
export interface ShownWallet {
  readonly id: string;
  /** What it calls itself. In a list, one that may be taken for another has its `id` after it. */
  readonly name: string;
  readonly icon?: string;
  /** How it is reached. `"any"`: a code that any wallet scans. */
  readonly kind?: NonNullable<Wallets.Info["kind"]>;
  /** The one thing to say beside its name. A later version may have others. */
  readonly tag?: { readonly _tag: Tag | (string & {}); readonly text: string };
  /** Its `id` is after its name. */
  readonly showsId: boolean;
  /** It was just pressed, and has not answered yet. */
  readonly isPressed: boolean;
  /** Where to get it, for this device. */
  readonly store?: string;
}

export const networkOf = (texts: Texts, state: State, id: number): ShownNetwork => {
  const { networks } = state;
  const { icon, instead, name } = labelled(texts, networks, id);
  return {
    id,
    name,
    ...(icon !== undefined && { icon }),
    instead,
    isTest: networks.find((network) => network.id === id)?.isTest === true,
    isCurrent: accountOf(state)?.chainId === id,
    isUnsupported: hasLeft(networks, id),
  };
};

export const shownOf = (texts: Texts, state: State): ShownAccount | undefined => {
  const account = accountOf(state);
  if (account === undefined) return undefined;
  const { address, chainId, hasOthers, isHost, isUnsure, profile, wallet } = account;
  const explorer = state.networks.find(({ id }) => id === chainId)?.explorer;
  return {
    address,
    short: inShort(address),
    ...(profile?.name !== undefined && { name: profile.name }),
    ...(profile?.picture !== undefined && { picture: profile.picture }),
    landscape: addressOf(landscape(address)),
    wallet: {
      id: wallet.id,
      name: nameOf(wallet),
      ...(wallet.icon !== undefined && { icon: wallet.icon }),
    },
    network: networkOf(texts, state, chainId),
    isUnsure,
    hasOthers,
    isHost,
    ...(explorer !== undefined && { explorer: `${explorer}/address/${address}` }),
  };
};

/** None on a network that the app does not have: nothing is read there. */
export const balanceOf = (
  texts: Texts,
  state: State,
  result: Query.Result<typeof GetBalance>,
): ShownBalance | undefined => {
  const chainId = accountOf(state)?.chainId;
  const network = state.networks.find(({ id }) => id === chainId);
  if (network === undefined) return undefined;
  const wei = weiOf(result);
  if (wei === undefined) return { _tag: "Reading", text: "…" };
  return wei === null
    ? { _tag: "Unread", text: texts["account.unread"] }
    : { _tag: "Known", text: amount(texts, wei, network), wei };
};

/** One wallet, by its name alone. */
export const oneWallet = (
  texts: Texts,
  device: Device,
  state: State,
  wallet: Wallets.Info,
  pressed: string | null = null,
): ShownWallet => {
  const { icon, id, kind } = wallet;
  const tag = pressed === id ? undefined : tagOf(state, device, wallet);
  const store = storeOf(wallet, device);
  return {
    id,
    name: nameOf(wallet),
    ...(icon !== undefined && { icon }),
    ...(kind !== undefined && { kind }),
    ...(tag !== undefined && { tag: { _tag: tag, text: texts[textOf(tag)] } }),
    showsId: false,
    isPressed: pressed === id,
    ...(store !== undefined && { store }),
  };
};

/**
 * Wallets that are shown together. Two of them that are reached in one way, and whose names look the same,
 * have their `id` after the name: that one of them was used last does not say which is which. One whose name
 * is not clear by itself has it too.
 */
export const walletsOf = (
  texts: Texts,
  device: Device,
  state: State,
  wallets: ReadonlyArray<Wallets.Info>,
  pressed: string | null = null,
): ReadonlyArray<ShownWallet> => {
  const looks = wallets.map((wallet) => `${lookOf(nameOf(wallet))} ${wallet.kind}`);
  const count = new Map<string, number>();
  for (const look of looks) count.set(look, (count.get(look) ?? 0) + 1);
  return wallets.map((wallet, at) => {
    const shown = oneWallet(texts, device, state, wallet, pressed);
    const hasTwin = count.get(looks[at]!)! > 1;
    return hasTwin || isUnclear(wallet)
      ? { ...shown, name: `${shown.name} ${shown.id}`, showsId: true }
      : shown;
  });
};
