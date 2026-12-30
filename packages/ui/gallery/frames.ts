/**
 * Every state of the wallet interface, drawn from a Model that is written by hand. The gallery shows
 * them, and the tests of the views read them.
 */
import { Effect, Layer } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { Capability, Failure } from "../src/internal/data.ts";
import { WalletAccountDef, type WalletAccountModel } from "../src/headless/account.def.ts";
import { walletAccountParts } from "../src/headless/account.parts.ts";
import { walletAccountOver } from "../src/internal/account/view.ts";
import { GetBalance } from "../src/internal/balances.ts";
import { WalletButtonDef, type WalletButtonModel } from "../src/headless/button.def.ts";
import { walletButtonParts } from "../src/headless/button.parts.ts";
import { walletButtonOver } from "../src/internal/button/view.ts";
import { GetCapabilities } from "../src/internal/capabilities.ts";
import type { Device } from "../src/internal/data.ts";
import { Step, WalletListDef, type WalletListModel } from "../src/headless/list.def.ts";
import { walletListParts } from "../src/headless/list.parts.ts";
import { walletListOver } from "../src/internal/list/view.ts";
import { WalletNetworksDef, type WalletNetworksModel } from "../src/headless/networks.def.ts";
import { walletNetworksParts } from "../src/headless/networks.parts.ts";
import { walletNetworksOver } from "../src/internal/networks/view.ts";
import { WalletRequestDef, type WalletRequestModel } from "../src/headless/request.def.ts";
import { walletRequestParts } from "../src/headless/request.parts.ts";
import { walletRequestOver } from "../src/internal/request/view.ts";
import { Unavailable } from "../src/internal/unavailable.ts";
import type { WalletButtonProps } from "../src/WalletButton.ts";
import type { Placed } from "../src/internal/props.ts";
import * as data from "./data.ts";

/** What is read of the account. What is left out is on its way. */
export interface Reads {
  /** `null` when it cannot be read. */
  readonly balance?: bigint | null;
  readonly can?: ReadonlyArray<Capability>;
}

/** One state of one component. */
export interface Frame<Model, Props = Placed> {
  /** What the person sees, or did. */
  readonly about: string;
  readonly model: Partial<Model>;
  readonly reads?: Reads;
  readonly props?: Props;
  /** Where it can happen. Default: anywhere. */
  readonly on?: "computer" | "phone";
}

const asked = (id: string) => ({ step: Step.Wallet({ id }) });
const failed = (failure: Failure, wallet = data.metaMask.id) => ({
  ...asked(wallet),
  state: data.changed(data.away, { picked: { wallet, failure } }),
});

// --- the button ---------------------------------------------------------------------------------

type Button = Frame<typeof WalletButtonModel.Type, WalletButtonProps>;
const one = { networkButton: false } as const;
const named = { networkButton: "name" } as const;

export const buttons = {
  B1: { about: "Nobody is connected", model: { state: data.away } },
  B2: {
    about: "A wallet is asked, and the list is closed",
    model: { state: data.asks(data.rainbow) },
  },
  "B2-replaces": {
    about: "The same, with an account that stays meanwhile",
    model: {
      state: data.changed(data.here, {
        connection: { _tag: "Connecting", wallet: data.rainbow.id, replaces: data.connected },
        picked: { wallet: data.rainbow.id, failure: null },
      }),
    },
  },
  B3: {
    about: "The account of the last visit, not confirmed yet",
    model: { state: data.changed(data.here, { connection: data.reconnecting }) },
  },
  B4: { about: "Connected", model: { state: data.here } },
  "B4-address": {
    about: "No name, and no network button",
    model: { state: data.changed(data.here, { profile: null }) },
    props: { ...one, show: ["name"] },
  },
  "B4-header": {
    about: "No name, beside the network",
    model: { state: data.changed(data.here, { profile: null }) },
  },
  "B4-named": {
    about: "The same, and the network has its name",
    model: { state: data.changed(data.here, { profile: null }) },
    props: named,
  },
  "B4-test": { about: "On a test network", model: { state: data.on(84532, "Base Sepolia") } },
  "B4-letter": {
    about: "On a network that has no icon",
    model: { state: data.on(1337, "First chain") },
  },
  "B4-name": { about: "The picture and the name", model: { state: data.here }, props: one },
  "B4-long": {
    about: "A name that is cut",
    model: { state: data.changed(data.here, { profile: data.treasury }) },
  },
  "B4-balance": {
    about: "With the balance",
    model: { state: data.here },
    reads: { balance: data.balance },
    props: { ...one, show: ["balance", "avatar", "name"] },
  },
  "B4-coming": {
    about: "The balance is on its way",
    model: { state: data.here },
    props: { ...one, show: ["balance", "avatar", "name"] },
  },
  "B4-network": {
    about: "With the network inside",
    model: { state: data.here },
    props: { ...one, show: ["network", "avatar", "name"] },
  },
  "B4-alone": {
    about: "The picture alone",
    model: { state: data.here },
    props: { ...one, show: ["avatar"] },
  },
  "B4-small": { about: "Small", model: { state: data.here }, props: { size: "small" } },
  B5: {
    about: "On a network that the site does not use",
    model: { state: data.changed(data.here, { connection: data.elsewhere }) },
  },
  "B5-named": {
    about: "The same, with its name",
    model: { state: data.changed(data.here, { connection: data.elsewhere }) },
    props: named,
  },
  "B5-alone": {
    about: "The same, with no network button",
    model: { state: data.changed(data.here, { connection: data.elsewhere }) },
    props: one,
  },
  B6: { about: "A request waits in the wallet", model: { state: data.waits("Send") } },
  "B6-alone": {
    about: "The same on the picture alone",
    model: { state: data.waits("Send") },
    props: { ...one, show: ["avatar"] },
  },
} satisfies Record<string, Button>;

// --- the wallets -----------------------------------------------------------------------------------

type List = Frame<typeof WalletListModel.Type>;

export const lists = {
  S1: { about: "The first wallets", model: {} },
  S2: {
    about: "No extension: a first visit",
    model: {
      state: data.changed(data.away, {
        connection: { _tag: "Disconnected" },
        wallets: [data.rainbow, data.trust, data.passkey, data.anyWallet],
      }),
    },
  },
  "S7-back": { about: "Opened from the account", model: {}, props: { canGoBack: true } },
  S9: {
    about: "Two wallets",
    model: { state: data.changed(data.away, { wallets: [data.metaMask, data.rainbow] }) },
  },
  "S9-one": {
    about: "One wallet",
    model: { state: data.changed(data.away, { wallets: [data.metaMask] }) },
  },
  S11: { about: "A wallet is still asked", model: { state: data.asks(data.rainbow) } },
  "S-same": {
    about: "Two wallets with one name",
    model: {
      state: data.changed(data.away, {
        connection: { _tag: "Disconnected" },
        wallets: [
          data.metaMask,
          data.changed(data.metaMask, { id: "com.example.wallet" }),
          data.rainbow,
        ],
      }),
    },
  },
  "S-strange": {
    about: "Names and pictures that nobody checked",
    model: { state: data.changed(data.away, { wallets: data.strange }) },
  },
  "S-none": {
    about: "No wallet at all",
    model: { state: data.changed(data.away, { wallets: [] }) },
  },
  S5: { about: "All wallets", model: { step: Step.AllWallets() } },
  "S5-many": {
    about: "Hundreds",
    model: { step: Step.AllWallets(), state: data.changed(data.away, { wallets: data.many }) },
  },
  "S5-loading": {
    about: "The rest is loading",
    model: {
      step: Step.AllWallets(),
      state: data.changed(data.away, { wallets: [data.metaMask, data.rainbow], more: "loading" }),
    },
  },
  "S5-failed": {
    about: "The rest could not be loaded",
    model: {
      step: Step.AllWallets(),
      state: data.changed(data.away, { wallets: [data.metaMask, data.rainbow], more: "failed" }),
    },
  },
  "S5-alone": {
    about: "No wallet in this browser, and the rest could not be loaded",
    model: {
      step: Step.AllWallets(),
      state: data.changed(data.away, { wallets: [], more: "failed" }),
    },
  },
  "S5-nothing": {
    about: "Nothing has this name",
    model: { step: Step.AllWallets(), search: "wallet of nobody" },
  },
  "S5-strange": {
    about: "Names that nobody checked, in rows",
    model: { step: Step.AllWallets(), state: data.changed(data.away, { wallets: data.strange }) },
  },

  W1: {
    about: "An extension is asked",
    on: "computer",
    model: { ...asked(data.metaMask.id), state: data.asks(data.metaMask) },
  },
  "W1-long": {
    about: "After some seconds",
    on: "computer",
    model: { ...asked(data.metaMask.id), state: data.asks(data.metaMask), isLong: true },
  },
  W3: {
    about: "A code to scan",
    on: "computer",
    model: { ...asked(data.rainbow.id), state: data.asks(data.rainbow, data.code) },
  },
  "W3-copied": {
    about: "Its link was copied",
    on: "computer",
    model: { ...asked(data.rainbow.id), state: data.asks(data.rainbow, data.code), isCopied: true },
  },
  "W3-any": {
    about: "A code for any wallet",
    on: "computer",
    model: { ...asked(data.anyWallet.id), state: data.asks(data.anyWallet, data.code) },
  },
  W4: {
    about: "The code is being made",
    on: "computer",
    model: { ...asked(data.rainbow.id), state: data.asks(data.rainbow) },
  },
  W6: {
    about: "The app of a wallet",
    on: "phone",
    model: { ...asked(data.rainbow.id), state: data.asks(data.rainbow, data.linked) },
  },
  "W6-soon": {
    about: "Its link is being made",
    on: "phone",
    model: { ...asked(data.rainbow.id), state: data.asks(data.rainbow) },
  },
  "W6-any": {
    about: "Any wallet, on a phone",
    on: "phone",
    model: { ...asked(data.anyWallet.id), state: data.asks(data.anyWallet, data.code) },
  },
  W7: {
    about: "The wallet with a passkey",
    model: { ...asked(data.passkey.id), state: data.asks(data.passkey) },
  },
  W8: {
    about: "The browser refused its window",
    model: { ...asked(data.passkey.id), state: data.asks(data.passkey, data.refused) },
  },
  W9: { about: "They said no", model: failed({ reason: "refused" }) },
  W2: { about: "An older request waits", model: failed({ reason: "pending" }) },
  "W10-noAccount": { about: "It gave no account", model: failed({ reason: "noAccount" }) },
  "W10-expired": {
    about: "The code is over",
    model: failed({ reason: "expired" }, data.rainbow.id),
  },
  "W10-unreachable": {
    about: "No connection",
    model: failed({ reason: "unreachable" }, data.rainbow.id),
  },
  "W10-blocked": {
    about: "Nobody opened its window",
    model: failed({ reason: "blocked" }, data.passkey.id),
  },
  "W10-unsupported": { about: "None of the networks", model: failed({ reason: "unsupported" }) },
  "W10-notSetUp": {
    about: "A mistake of the site",
    model: failed({ reason: "notSetUp" }, data.rainbow.id),
  },
  "W10-noAnswer": {
    about: "The same, of an app on this phone: nobody saw a code",
    on: "phone",
    model: failed({ reason: "expired" }, data.rainbow.id),
  },
  "W10-unknown": {
    about: "Anything else, with its words",
    model: failed({
      reason: "unknown",
      words: "Internal JSON-RPC error: the vault is not initialized (0x7b2a).",
    }),
  },

  G1: { about: "What a wallet is", model: { step: Step.NoWallet() } },
  "G1-few": {
    about: "The same, with no passkey",
    model: { step: Step.NoWallet(), state: data.changed(data.away, { wallets: [data.rainbow] }) },
  },
} satisfies Record<string, List>;

// --- the account -------------------------------------------------------------------------------------

type Account = Frame<typeof WalletAccountModel.Type>;

export const accounts = {
  A1: {
    about: "The account",
    model: {},
    reads: { balance: data.balance, can: ["atomic", "paymasterService"] },
  },
  "A1-long": {
    about: "A long name, a lot of ether, and a wallet that can do all of it",
    model: { state: data.changed(data.here, { profile: data.treasury }) },
    reads: {
      balance: 1_204_332_500_000_000_000_000_000n,
      can: ["atomic", "paymasterService", "auxiliaryFunds"],
    },
  },
  "A1-one": {
    about: "The site has one network",
    model: { state: data.changed(data.here, { networks: data.networks.slice(0, 1) }) },
    reads: { balance: 0n },
  },
  "A1-elsewhere": {
    about: "On a network that the site does not use",
    model: { state: data.changed(data.here, { connection: data.elsewhere }) },
  },
  "A1-unsure": {
    about: "The account of the last visit, until its wallet says that it is still so",
    model: { state: data.changed(data.here, { connection: data.reconnecting }) },
    reads: { balance: data.balance },
  },
  A2: {
    about: "No name, and the balance is on its way",
    model: { state: data.changed(data.here, { profile: null }) },
  },
  "A2-unread": {
    about: "The balance cannot be read",
    model: { state: data.changed(data.here, { profile: null }) },
    reads: { balance: null },
  },
  A3: {
    about: "Several accounts",
    model: { state: data.changed(data.here, { connection: data.several }) },
    reads: { balance: 1n },
  },
  A4: {
    about: "The page is inside the wallet",
    model: {
      state: data.changed(data.here, { connection: data.changed(data.connected, { host: true }) }),
    },
    reads: { balance: data.balance, can: ["atomic"] },
  },
  A5: {
    about: "The address was copied",
    model: { isCopied: true },
    reads: { balance: data.balance },
  },
} satisfies Record<string, Account>;

// --- the networks --------------------------------------------------------------------------------------

type Networks = Frame<typeof WalletNetworksModel.Type>;
const moving = (
  reason: "refused" | "pending" | "cannot" | "unknown" | null,
  state = data.here,
) => ({
  picked: 8453,
  state: data.changed(state, { moving: { chainId: 8453, failure: reason && { reason } } }),
});

export const networks = {
  N1: { about: "The networks of the site", model: {}, props: { canGoBack: true } },
  "N1-elsewhere": {
    about: "The wallet is on another one",
    model: {
      state: data.changed(data.here, {
        networks: data.networks.slice(0, 2),
        connection: data.elsewhere,
      }),
    },
  },
  N2: { about: "The wallet is asked", model: moving(null) },
  "N2-window": {
    about: "The browser refused its window",
    model: moving(null, data.waits("Switch", data.refused)),
  },
  "N2-app": {
    about: "It is an app of a phone",
    model: moving(null, data.waits("Switch", data.app)),
  },
  N3: { about: "They said no", model: moving("refused") },
  "N3-pending": { about: "A payment waits", model: moving("pending") },
  "N3-cannot": { about: "The wallet cannot", model: moving("cannot") },
  "N3-unknown": { about: "Anything else", model: moving("unknown") },
} satisfies Record<string, Networks>;

// --- what waits in the wallet ----------------------------------------------------------------------------

type Request = Frame<typeof WalletRequestModel.Type>;

export const requests = {
  P1: { about: "A payment waits in an extension", model: { state: data.waits("Send"), late: 1 } },
  "P1-long": {
    about: "After some seconds",
    model: { state: data.waits("Sign"), late: 1, long: 1 },
  },
  P2: {
    about: "The wallet is on a phone",
    on: "computer",
    model: { state: data.waits("Send", data.app), late: 1 },
  },
  P3: {
    about: "The wallet is an app of this phone",
    on: "phone",
    model: { state: data.waits("Send", data.app) },
  },
  P4: {
    about: "The browser refused its window",
    model: { state: data.waits("Sign", data.refused) },
  },
} satisfies Record<string, Request>;

const offline = new Unavailable({ message: "The node is offline" });

/** What a frame says is read: nothing asks a node for it. */
const read = <A>(value: A | null | undefined): AsyncResult.AsyncResult<A, Unavailable> =>
  value === undefined
    ? AsyncResult.initial(true)
    : value === null
      ? AsyncResult.fail(offline)
      : AsyncResult.success(value);

/** Layer: nothing is read. What a frame says of it is there already. */
export const unread = Layer.merge(
  GetBalance.toLayer(() => Effect.never),
  GetCapabilities.toLayer(() => Effect.never),
);

// --- as components ------------------------------------------------------------------------------------------

/** A button that stays as it is, whatever is pressed. The others are the same. */
export const button = (
  { model, reads: { balance } = {} }: Button,
  device: Device = data.computer,
) => {
  const queries = { balance: read(balance) };
  return walletButtonOver(
    WalletButtonDef.make({
      init: () => ({
        state: data.here,
        device,
        panel: null,
        before: null,
        from: null,
        isByNetwork: false,
        opened: 0,
        status: "",
        ...model,
      }),
      update: ($) => $.model,
      parts: (p, model) => walletButtonParts({ ...p, queries }, model),
    }),
  );
};

export const list = ({ model }: List, device: Device = data.computer) => {
  const { state = data.away } = model;
  return walletListOver(
    WalletListDef.make({
      init: () => ({
        state,
        device,
        step: Step.Wallets(),
        from: "Wallets",
        isBack: false,
        search: "",
        order: state.wallets.map(({ id }) => id),
        pressed: null,
        isLong: false,
        isCopied: false,
        ...model,
      }),
      update: ($) => $.model,
      parts: walletListParts,
    }),
  );
};

export const account = ({ model, reads: { balance, can } = {} }: Account) => {
  const queries = { balance: read(balance), capabilities: read(can) };
  return walletAccountOver(
    WalletAccountDef.make({
      init: () => ({ state: data.here, left: null, isCopied: false, ...model }),
      update: ($) => $.model,
      parts: (p, model) => walletAccountParts({ ...p, queries }, model),
    }),
  );
};

export const network = ({ model }: Networks, device: Device = data.computer) =>
  walletNetworksOver(
    WalletNetworksDef.make({
      init: () => ({ state: data.here, device, picked: null, isBack: false, ...model }),
      update: ($) => $.model,
      parts: walletNetworksParts,
    }),
  );

export const request = ({ model }: Request, device: Device = data.computer) =>
  walletRequestOver(
    WalletRequestDef.make({
      init: () => ({ state: data.here, device, leads: true, late: null, long: null, ...model }),
      update: ($) => $.model,
      parts: walletRequestParts,
    }),
  );
