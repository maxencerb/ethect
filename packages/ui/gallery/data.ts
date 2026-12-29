/** What the frames are made of. No wallet is behind them, and no person. */
import { Redacted } from "effect";
import type { Address, Connection, Wallets } from "@ethect/core";
import type {
  Balance,
  Capabilities,
  Capability,
  Code,
  Device,
  Network,
  Profile,
  State,
  Waiting,
} from "../src/internal/data.ts";
import { start } from "../src/internal/data.ts";
import { known } from "../src/internal/look/marks.ts";

/** A copy of a state, of a connection or of a wallet, with a part of it changed. */
export const changed = <A extends object>(whole: A, change: Partial<A>): A =>
  Object.assign({}, whole, change);

const logo = (name: string) => new URL(`./logos/${name}.svg`, import.meta.url).href;
/** A wallet may give any address for its picture: this one has nothing behind it. */
const broken = "data:image/png;base64,AAAA";
const drawn = (width: number, height: number, body: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${body}</svg>`,
  )}`;

const extension = (id: string, name: string, icon: string): Wallets.Info => ({
  id,
  name,
  icon: logo(icon),
  kind: "extension",
});
const phone = (id: string, name: string, icon: string): Wallets.Info => ({
  id,
  name,
  icon: logo(icon),
  kind: "phone",
  get: {
    ios: `https://apps.apple.com/app/${icon}`,
    android: `https://play.google.com/store/apps/details?id=${id}`,
    site: `https://${icon}.example/download`,
  },
});

// --- wallets -----------------------------------------------------------------------------

export const metaMask = extension("io.metamask", "MetaMask", "metaMask");
export const rabby = extension("io.rabby", "Rabby Wallet", "rabby");
export const zerion = extension("io.zerion.wallet", "Zerion", "zerion");
export const rainbow = phone("me.rainbow", "Rainbow", "rainbow");
export const trust = phone("com.trustwallet.app", "Trust Wallet", "trust");
export const safe = phone("app.safe", "Safe", "safe");
export const ledger = phone("com.ledger", "Ledger Wallet", "ledger");
export const imToken = phone("im.token.app", "imToken", "imToken");
export const passkey: Wallets.Info = {
  id: "com.coinbase.keys",
  name: "Coinbase Wallet (passkey)",
  icon: logo("coinbase"),
  kind: "passkey",
};
export const anyWallet: Wallets.Info = {
  id: "walletconnect",
  name: "WalletConnect",
  icon: logo("walletConnect"),
  kind: "any",
};

export const phones = [rainbow, trust, safe, ledger, imToken];
export const some = [
  metaMask,
  rabby,
  zerion,
  rainbow,
  trust,
  passkey,
  safe,
  ledger,
  imToken,
  anyWallet,
];
/** As many as the lists of WalletConnect have. */
export const many: ReadonlyArray<Wallets.Info> = [
  ...some,
  ...Array.from({ length: 300 }, (_, at) =>
    changed(phones[at % phones.length]!, {
      id: `com.example.${at}`,
      name: `Example ${at + 1}`,
    }),
  ),
];

/** Names and pictures are the words of the wallets themselves, and nobody reads them first. */
export const strange: ReadonlyArray<Wallets.Info> = [
  {
    id: "com.example.long",
    name: "A very long name that does not end ".repeat(6),
    kind: "extension",
  },
  { id: "com.example.emoji", name: "🦊 Fox 🚀", icon: broken, kind: "extension" },
  { id: "com.example.arabic", name: "محفظة الأمان", icon: logo("safe"), kind: "extension" },
  {
    id: "com.example.wide",
    name: "Wide",
    icon: drawn(
      96,
      24,
      '<path fill="#c33" d="M0 0h96v24H0z"/><path fill="#fff" d="M8 8h80v8H8z"/>',
    ),
    kind: "extension",
  },
  {
    id: "com.example.black",
    name: "Black",
    icon: drawn(
      24,
      24,
      '<circle cx="12" cy="12" r="9" fill="none" stroke="#000" stroke-width="3"/>',
    ),
    kind: "extension",
  },
  {
    id: "com.example.white",
    name: "White",
    icon: drawn(24, 24, '<path fill="#fff" d="M0 0h24v24H0z"/>'),
    kind: "extension",
  },
];

// --- networks ------------------------------------------------------------------------------

const network = (id: number, explorer?: string, isTest = false): Network => ({
  id,
  name: known(id)!.name,
  symbol: "ETH",
  decimals: 18,
  isTest,
  ...(explorer !== undefined && { explorer }),
});
export const networks: ReadonlyArray<Network> = [
  network(1, "https://etherscan.io"),
  network(8453, "https://basescan.org"),
  network(10, "https://optimistic.etherscan.io"),
  network(42161, "https://arbiscan.io"),
  changed(network(137, "https://polygonscan.com"), { symbol: "POL" }),
  network(11155111, "https://sepolia.etherscan.io", true),
];

// --- the account -----------------------------------------------------------------------------

/** The first account of anvil and Hardhat: its key is public, and it is nobody's. */
export const address = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const other = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as Address.Address;

const account = { wallet: metaMask.id, accounts: [address], chainId: 1 } as const;
export const connected: Connection.Connected = { _tag: "Connected", ...account };
export const reconnecting: Connection.Reconnecting = { _tag: "Reconnecting", ...account };
export const several: Connection.Connected = changed(connected, { accounts: [address, other] });
/** On a network that the site does not use. */
export const elsewhere: Connection.Connected = changed(connected, { chainId: 100 });

export const alice: Profile = { address, name: "alice.eth" };
export const treasury: Profile = {
  address,
  name: "treasury.operations.a-very-long-company-name.eth",
};
export const balanceOf = (wei: bigint | null, chainId = 1): Balance => ({ address, chainId, wei });
export const balance = balanceOf(1_234_500_000_000_000_000n);
export const able = (...can: ReadonlyArray<Capability>): Capabilities => ({
  address,
  chainId: 1,
  can,
});

// --- what the components are told ---------------------------------------------------------------

/** Nobody is connected. They left MetaMask on their last visit. */
export const away: State = changed(start({ _tag: "Disconnected", left: metaMask.id }), {
  wallets: some,
  networks,
});
/** An account is there. */
export const here: State = changed(away, { connection: connected, profile: alice });
/** The same account on one more network, with the picture that we have for it, or with none. */
export const on = (id: number, name: string): State =>
  changed(here, {
    connection: changed(connected, { chainId: id }),
    networks: [...networks, { id, name, symbol: "ETH", decimals: 18, isTest: true }],
  });

/** A wallet is asked to connect. What it shows comes a little later, or never. */
export const asks = (wallet: Wallets.Info, shows: Waiting["shows"] = null): State =>
  changed(away, {
    connection: { _tag: "Connecting", wallet: wallet.id, left: metaMask.id },
    waiting: { id: 1, wallet: wallet.id, for: "Connect", shows },
    picked: { wallet: wallet.id, failure: null },
  });
/** A wallet that is connected is asked for something. */
export const waits = (wants: Waiting["for"], shows: Waiting["shows"] = null): State =>
  changed(here, {
    waiting: { id: 1, wallet: metaMask.id, for: wants, shows },
  });

/** It has the length of a real one, and nothing listens to it. */
const inert =
  "wc:1743646e0dececa86ee49c9b11794006848272cb7c978d75e973174e99474bf5@2?expiryTimestamp=1767225600&relay-protocol=irn&symKey=8f01097ec8237e49eafcbcde26d8060922ca85c7f04bbba0b9f470a8bdb4d790";
/** What the service says of the code, for whichever wallet waits with one. */
export const secret: Code = {
  id: 1,
  uri: Redacted.make(inert),
  link: Redacted.make(`rainbow://wc?uri=${encodeURIComponent(inert)}`),
};
export const code: Waiting["shows"] = { _tag: "Code", hasLink: false };
export const linked: Waiting["shows"] = { _tag: "Code", hasLink: true };
export const refused: Waiting["shows"] = { _tag: "Window" };
export const app: Waiting["shows"] = { _tag: "App", link: "metamask://" };

export const computer: Device = { system: "other", isNarrow: false };
export const iPhone: Device = { system: "ios", isNarrow: true };
export const android: Device = { system: "android", isNarrow: true };
