/** The states that a story gives to a component, as the service would. */
import type { Connection, Wallets } from "@ethect/core";
import { type Failure, type Network, start, type State } from "../src/internal/data.ts";
import { alice } from "./app.ts";

export const extension: Wallets.Info = { id: "one", name: "One", kind: "extension" };
export const other: Wallets.Info = { id: "two", name: "Two", kind: "extension" };
export const phone: Wallets.Info = { id: "phone", name: "Phone", kind: "phone" };
export const passkey: Wallets.Info = { id: "key", name: "Key", kind: "passkey" };
export const any: Wallets.Info = { id: "wc", name: "WalletConnect", kind: "any" };

const network = (id: number, name: string): Network => ({
  id,
  name,
  symbol: "ETH",
  decimals: 18,
  isTest: false,
});

/** What the service says of a page with these wallets and two networks. */
export const known = (change: Partial<State> = {}): State =>
  Object.assign({}, start(), {
    wallets: [extension, other, phone, passkey, any],
    networks: [network(1, "Ethereum"), network(8453, "Base")],
    ...change,
  });

export const connected = (
  wallet = "one",
  more: Partial<Connection.Connected> = {},
): Connection.Connected => ({
  _tag: "Connected",
  wallet,
  accounts: [alice],
  chainId: 1,
  ...more,
});
export const reconnecting = (wallet = "one"): Connection.Reconnecting => ({
  _tag: "Reconnecting",
  wallet,
  accounts: [alice],
  chainId: 1,
});
export const disconnected = (left?: string): Connection.Disconnected => ({
  _tag: "Disconnected",
  ...(left !== undefined && { left }),
});

/** A wallet that is asked to connect: the state of the connection follows. */
export const asked = (
  wallet: string,
  { replaces, shows = null }: { replaces?: Connection.Connected; shows?: Shows } = {},
): Pick<State, "connection" | "picked" | "waiting"> => ({
  connection: { _tag: "Connecting", wallet, ...(replaces !== undefined && { replaces }) },
  picked: { wallet, failure: null },
  waiting: { id: 1, wallet, for: "Connect", shows },
});
type Shows = NonNullable<State["waiting"]>["shows"];

export const failed = (
  wallet: string,
  reason: Failure["reason"] = "refused",
): Pick<State, "picked"> => ({ picked: { wallet, failure: { reason } } });

export const code = (hasLink = false): Shows => ({ _tag: "Code", hasLink });
export const app = (link = "https://phone.example"): Shows => ({ _tag: "App", link });
export const refusedWindow: Shows = { _tag: "Window" };

/** Something else that waits in the wallet. */
export const waits = (
  id: number,
  what: "Connect" | "Send" | "Sign" | "Switch" | "Watch" = "Send",
  shows: Shows = null,
  wallet = "one",
): Pick<State, "waiting"> => ({ waiting: { id, wallet, for: what, shows } });

export const aPhone = { system: "ios", isNarrow: true } as const;
