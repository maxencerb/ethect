/**
 * The texts of the interface. A name between braces is replaced by the name of a wallet or of a
 * network, which is not translated: each may be anywhere in its sentence, once.
 *
 * Every text is optional, and so is each one that a later version adds: a new text breaks no translation, and
 * the one that is missing is said in English. `Required<Language>` has the compiler ask for each.
 */
export interface Language {
  /** The tag of the language, `"fr"` or `"pt-BR"`: numbers are written for it, and it gives the direction. */
  readonly locale: string;

  // --- the button ---------------------------------------------------------------

  /** The button, with nobody connected. */
  readonly "button.connect"?: string;
  /** The button, while a wallet is asked and the list is closed. */
  readonly "button.connecting"?: string;
  /** What a screen reader says of the button that shows a picture alone. */
  readonly "button.account"?: string;
  /** What a screen reader says of the mark on the button: a request waits. Uses `{wallet}`. */
  readonly "button.waiting"?: string;
  /** What a screen reader says of an account of the last visit, which its wallet has not confirmed yet. */
  readonly "button.checking"?: string;

  // --- the list of wallets ------------------------------------------------------

  /** The title of the list. */
  readonly "selector.title"?: string;
  /** On the wallet they used last. Keep it short. */
  readonly "selector.recent"?: string;
  /** On a wallet that is an extension of this browser. Keep it short. */
  readonly "selector.extension"?: string;
  /** On a wallet reached with a phone, seen on a computer. Keep it short. */
  readonly "selector.scan"?: string;
  /** On a wallet that is an app of this phone. Keep it short. */
  readonly "selector.app"?: string;
  /** On the wallet that needs nothing but a passkey. Keep it short. */
  readonly "selector.passkey"?: string;
  /** On a wallet that is being asked: its row opens its screen again. Keep it short. */
  readonly "selector.waiting"?: string;
  /** The row that opens the whole list, and the title of that list. */
  readonly "selector.all"?: string;
  /** The field that searches the whole list. */
  readonly "selector.search"?: string;
  /** The search found no wallet. */
  readonly "selector.none"?: string;
  /** The rest of the list could not be loaded. */
  readonly "selector.unread"?: string;
  /** There is no wallet to pick: nothing was found in this browser, and the app has no other way. */
  readonly "selector.empty"?: string;
  /** The link for somebody who has no wallet. */
  readonly "selector.new"?: string;

  // --- on every panel -------------------------------------------------------------

  readonly "nav.close"?: string;
  readonly "nav.back"?: string;
  /** Back to the list, from the screen of a wallet. It gives up no request. */
  readonly "nav.other"?: string;

  // --- a code to scan ---------------------------------------------------------------

  /** The title, for one wallet. Uses `{wallet}`. */
  readonly "qr.title"?: string;
  /** The title, for any wallet. */
  readonly "qr.general"?: string;
  /** Under the title, for one wallet. Uses `{wallet}`. */
  readonly "qr.explain"?: string;
  /** Under the title, for any wallet. */
  readonly "qr.other"?: string;
  /** Copies what the code says. */
  readonly "qr.copy"?: string;
  /** Instead of the one before, for a moment. */
  readonly "qr.copied"?: string;
  /** What a screen reader says of the code. The link to copy is beside it. */
  readonly "qr.alt"?: string;

  // --- a wallet is asked ------------------------------------------------------------

  /** The title. Uses `{wallet}`. */
  readonly "screen.confirm"?: string;
  /** Under the title. Do not say that a window opened: nobody knows. */
  readonly "screen.window"?: string;
  /** After some seconds, for an extension. */
  readonly "screen.lookup"?: string;
  /** Under the title, for the wallet that needs nothing but a passkey. Uses `{wallet}`. */
  readonly "screen.passkey"?: string;
  /** While the code, or the link, is being made. */
  readonly "screen.preparing"?: string;
  /** Opens the app or the window of a wallet. Uses `{wallet}`. */
  readonly "screen.open"?: string;
  /** Where to get a wallet. Uses `{wallet}`. */
  readonly "screen.get"?: string;

  // --- when it goes wrong -------------------------------------------------------------

  /** They said no: it is no error. Uses `{wallet}`. */
  readonly "error.refused"?: string;
  /** The wallet still shows an older request, and takes no other: to connect, or to switch. Uses `{wallet}`. */
  readonly "error.pending"?: string;
  /** Uses `{wallet}`. */
  readonly "error.noAccount"?: string;
  readonly "error.expired"?: string;
  readonly "error.unreachable"?: string;
  /** The browser refused the window. Uses `{wallet}`. */
  readonly "error.blocked"?: string;
  /** Uses `{wallet}`. */
  readonly "error.unsupported"?: string;
  readonly "error.notSetUp"?: string;
  /** For `"expired"`, where a link opened the app of the wallet and nobody saw a code. Uses `{wallet}`. */
  readonly "error.noAnswer"?: string;
  /** Uses `{wallet}`. */
  readonly "error.unknown"?: string;
  /** Asks the wallet again. */
  readonly "error.again"?: string;
  /** Makes another code, once the first one is over. */
  readonly "error.newCode"?: string;
  /** Opens what the wallet said, in its own words. */
  readonly "error.details"?: string;

  // --- no wallet yet --------------------------------------------------------------------

  readonly "intro.title"?: string;
  /** What a wallet is. */
  readonly "intro.what"?: string;
  /** The button for the wallet that needs nothing but a passkey. Uses `{wallet}`. */
  readonly "intro.passkey"?: string;

  // --- the account ------------------------------------------------------------------------

  /** The title of the panel. */
  readonly "account.title"?: string;
  readonly "account.copy"?: string;
  /** Instead of the one before, for a moment. */
  readonly "account.copied"?: string;
  /** The label of a line. */
  readonly "account.network"?: string;
  /** The label of a line. */
  readonly "account.balance"?: string;
  /** In place of the balance, when it cannot be read. */
  readonly "account.unread"?: string;
  /** The label of a line. */
  readonly "account.wallet"?: string;
  /** What a screen reader says of the list of the three below. Uses `{wallet}`. */
  readonly "account.can"?: string;
  /** The wallet asks once for all that a site does together. */
  readonly "account.atomic"?: string;
  /** With this wallet a site can pay the network fees. Do not say that this site does. */
  readonly "account.paymasterService"?: string;
  /** The wallet pays with more than the account has, such as the balance of an exchange. */
  readonly "account.auxiliaryFunds"?: string;
  /** The wallet has several accounts. Uses `{wallet}`. */
  readonly "account.several"?: string;
  readonly "account.explorer"?: string;
  readonly "account.change"?: string;
  readonly "account.leave"?: string;

  // --- the networks -------------------------------------------------------------------------

  /** The title of the panel, and what a screen reader says of the button of the network. */
  readonly "network.title"?: string;
  /** On the network the wallet is on. Keep it short. */
  readonly "network.current"?: string;
  /** On a network where nothing is worth money. Keep it short. */
  readonly "network.test"?: string;
  /** The wallet is on a network that the site does not use. */
  readonly "network.unsupported"?: string;
  /** The name of a network that nobody named. Uses `{network}`, which is its number. */
  readonly "network.unnamed"?: string;
  /** The wallet is asked to go to the network of the title. Uses `{wallet}`. */
  readonly "network.confirm"?: string;
  /** They said no. Uses `{wallet}`. */
  readonly "network.refused"?: string;
  /** Uses `{wallet}`. */
  readonly "network.cannot"?: string;
  /** Uses `{wallet}`. */
  readonly "network.unknown"?: string;
  /** Back to the networks. */
  readonly "network.other"?: string;

  // --- a request waits in the wallet ----------------------------------------------------------

  /** A message to sign. Uses `{wallet}`. */
  readonly "request.sign"?: string;
  /** A payment, or another transaction. Do not promise that it goes well. Uses `{wallet}`. */
  readonly "request.send"?: string;
  /** Uses `{wallet}`. */
  readonly "request.switch"?: string;
  /** The wallet is asked to show a token. Uses `{wallet}`. */
  readonly "request.watch"?: string;
  /** The wallet is on a phone, and this is a computer. Uses `{wallet}`. */
  readonly "request.phone"?: string;

  // --- what is said to a screen reader, once it happened ----------------------------------------

  /** Uses `{wallet}`. */
  readonly "status.connected"?: string;
  readonly "status.disconnected"?: string;
  /** Uses `{network}`. */
  readonly "status.network"?: string;
}

/** A language with all its texts, as the components read it. */
export type Texts = Required<Language>;
