import { Context, type Effect, type Stream } from "effect";
import type { Address, Connection, Signer } from "@ethect/core";
import type { Balance, Capabilities, Code, Panel, State } from "./data.ts";

/** What a place of the page is told: a button, a list, or what says that the wallet waits. */
export type Told =
  /** A program asks for a panel. */
  | { readonly _tag: "Open"; readonly panel: Panel }
  /** A program asks to close the one that is open. */
  | { readonly _tag: "Close" }
  /** Whether it is the one that says what waits in the wallet: of all that could, one does. */
  | { readonly _tag: "Leads"; readonly leads: boolean };

/** The wallet interface of an app: what a program asks of it, and what its components show and do. */
export class WalletUi extends Context.Service<
  WalletUi,
  {
    // --- for a program ----------------------------------------------------------

    /** The connection: the one there is, else the one made in the list, which this opens. */
    readonly connect: Effect.Effect<Connection.Connected, Signer.Rejected>;
    /** Opens a panel of the button. With nobody connected, it is the list of wallets. */
    readonly open: (panel: Panel) => Effect.Effect<void>;
    /** Closes what is open, as its person would. */
    readonly close: Effect.Effect<void>;

    // --- what the components show ------------------------------------------------

    readonly get: Effect.Effect<State>;
    /** All they show, now and each time a part of it changes. */
    readonly changes: Stream.Stream<State>;
    /**
     * The code that the wallet is asked with, now and each time there is another one, or none. There is a
     * key in it: `changes` only says that there is a code. Draw it, and keep it nowhere.
     */
    readonly code: Stream.Stream<Code | null>;
    /** The balance of an account, again and again while this runs. The last one known comes first. */
    readonly balance: (address: Address.Address, chainId: number) => Stream.Stream<Balance>;
    /**
     * What the connected wallet can do for an account on a network. The last answer known comes first,
     * then the one of now, and nothing for a wallet that gives none.
     */
    readonly capabilities: (
      address: Address.Address,
      chainId: number,
    ) => Stream.Stream<Capabilities>;

    // --- what they do -------------------------------------------------------------

    /**
     * Asks a wallet for its accounts. It goes on when the list is closed: an extension may still say
     * yes. `picked` says how it goes.
     */
    readonly pick: (wallet: string) => Effect.Effect<void>;
    /** The list is closed: a code is given up, nothing else is, and a failure is forgotten. */
    readonly leave: Effect.Effect<void>;
    /**
     * The code has left the page, by its link or by a copy of it: an app may say yes once the list is
     * closed, and `leave` does not give that code up.
     */
    readonly handOver: Effect.Effect<void>;
    /**
     * On a phone: opens the app of the wallet that is asked, as a press on its link does. The browser
     * lets a page do it for a moment after a press: later, it does nothing, and the link is there. Once
     * for each request, whichever component asks.
     */
    readonly openApp: Effect.Effect<void>;
    /** Opens the window that the browser refused. To run in a click. */
    readonly openWindow: Effect.Effect<void>;
    /**
     * The person closed what says that the wallet waits. It still does: the button has its mark. On a page
     * with no button, a request whose window the browser refused is given up.
     */
    readonly dismiss: Effect.Effect<void>;
    /** Says it again: they pressed the button that has the mark. */
    readonly remind: Effect.Effect<void>;
    /** Asks the wallet to go to a network. `moving` says how it goes, and who asks shows it. */
    readonly move: (chainId: number) => Effect.Effect<void>;
    /** The panel of the networks is closed, or shows the list again: a failure is forgotten. */
    readonly settle: Effect.Effect<void>;
    readonly disconnect: Effect.Effect<void>;
    /** Loads the wallets that the list does not have yet. `more` of the state says how it goes. */
    readonly loadMore: Effect.Effect<void>;
    /**
     * A button is on the page, a list, or what says that the wallet waits, at this element, with the
     * panel that it has open: what it is told. It is there until the stream ends. One of them is asked
     * at a time, one that the person can reach.
     */
    readonly place: (
      element: Element,
      what: "Button" | "List" | "Request",
      open: Stream.Stream<Panel | null>,
    ) => Stream.Stream<Told>;
  }
>()("@ethect/ui/WalletUi") {}
