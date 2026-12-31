import type { Connection, Wallets } from "@ethect/core";
import type { Device, State } from "../data.ts";
import { askedOf } from "../reading.ts";
import type { Key } from "../text/say.ts";

/** What is said of a wallet beside its name: the end of the key of its text. */
export type Tag = "recent" | "extension" | "scan" | "app" | "passkey" | "waiting";
export const textOf = (tag: Tag): Key => `selector.${tag}`;

/** The `id` of `window.ethereum`, which names no wallet. */
const INJECTED = "injected";

/**
 * A wallet by its `id`, which is its name too until it announces itself. `"injected"` leaves the list once
 * another wallet announces itself, and may be the one that is connected.
 */
export const walletOf = (wallets: State["wallets"], id: string): Wallets.Info =>
  wallets.find((wallet) => wallet.id === id) ?? {
    id,
    name: id === INJECTED ? "Browser wallet" : id,
  };

/** The wallet they used last, by its `id`: it is the first of the list. */
export const lastUsed = (connection: Connection.State): string | undefined => {
  switch (connection._tag) {
    case "Disconnected":
      return connection.left;
    case "Connecting":
      return connection.replaces?.wallet ?? connection.left;
    default:
      return connection.wallet;
  }
};

/** The last wallet they used first, then the others in the order of the app. */
export const ordered = ({ connection, wallets }: State): State["wallets"] => {
  const last = lastUsed(connection);
  const at = last === undefined ? -1 : wallets.findIndex(({ id }) => id === last);
  return at <= 0 ? wallets : [wallets[at]!, ...wallets.slice(0, at), ...wallets.slice(at + 1)];
};

/** The one thing to say of a wallet in the list, if there is one. */
export const tagOf = (state: State, device: Device, wallet: Wallets.Info): Tag | undefined => {
  if (wallet.id === askedOf(state)) return "waiting";
  if (wallet.id === lastUsed(state.connection)) return "recent";
  switch (wallet.kind) {
    case "phone":
      return device.system === "other" ? "scan" : "app";
    case "any":
      return undefined;
    default:
      return wallet.kind;
  }
};

/**
 * A name as it is looked for, and as it is told from another one: with no accents, no capitals, and
 * nothing that is not seen. A page draws several spaces as one.
 */
export const plain = (name: string): string =>
  name
    .normalize("NFKD")
    .replace(/[\p{M}\p{Default_Ignorable_Code_Point}]/gu, "")
    .replace(/\s+/g, " ")
    .toLowerCase();

/** An extension may give a name of any length. A sentence that has it keeps its button on the screen. */
const LONGEST = 64;
const cut = (name: string) => {
  const letters = Array.from(name);
  return letters.length > LONGEST ? `${letters.slice(0, LONGEST - 1).join("")}…` : name;
};

/**
 * The name of a wallet, where something else says that it is reached with a passkey. One that says none
 * is called by its `id`: a row has to say what a press on it asks.
 */
export const nameOf = ({ id, kind, name }: Wallets.Info): string => {
  const said = (kind === "passkey" ? name.replace(/ *\(passkey\)$/i, "") : name).trim();
  return cut(plain(said).trim() === "" ? id : said);
};

/**
 * Whether the `id` has to say which wallet it is, whatever else is in the list. A letter that ASCII does
 * not have may look like one that it has, as the "a" of the Cyrillic alphabet does in "MetaMask".
 */
export const isUnclear = (wallet: Wallets.Info): boolean => {
  const name = nameOf(wallet);
  return name !== wallet.id && wallet.id !== INJECTED && /[^ -~]/.test(plain(name));
};

/** The page that gives a wallet to somebody who has this device. */
export const storeOf = ({ get }: Wallets.Info, { system }: Device): string | undefined =>
  system === "other" ? get?.site : (get?.[system] ?? get?.site);

/**
 * Whether the wallet has an icon in the menu of the extensions. The browser that is inside the app of
 * a wallet has no such menu.
 */
export const hasMenu = ({ kind }: Wallets.Info, { system }: Device): boolean =>
  kind === "extension" && system === "other";
