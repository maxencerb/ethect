/** What is read of a state, by the service, the updates and the views. */
import type { Connection, Wallets } from "@ethect/core";
import type { Device, State, Waiting } from "./data.ts";

/** Whether any network or wallet list has come from the service. */
export const isKnown = ({ networks, wallets, more }: State): boolean =>
  networks.length > 0 || wallets.length > 0 || more !== "none";

/** The connection whose account is shown: also the one before, while another wallet is asked. */
export const heldOf = (
  connection: Connection.State,
): Connection.Connected | Connection.Reconnecting | undefined => {
  switch (connection._tag) {
    case "Disconnected":
      return undefined;
    case "Connecting":
      return connection.replaces;
    default:
      return connection;
  }
};

/** The wallet that is asked to connect, whoever asked it. */
export const askedOf = ({ connection, picked }: State): string | undefined =>
  picked !== null && picked.failure === null
    ? picked.wallet
    : connection._tag === "Connecting"
      ? connection.wallet
      : undefined;

/** The wallet that the page runs inside. There is no other to pick. */
export const hostOf = ({ wallets }: State): Wallets.Info | undefined =>
  wallets.find((wallet) => wallet.host === true);

/**
 * What waits in the wallet of an account: a message, a payment, another network. Of a wallet that is
 * asked to connect, the list says it.
 */
export interface Request extends Waiting {
  readonly for: Exclude<Waiting["for"], "Connect">;
}
export const isRequest = (waiting: Waiting | null): waiting is Request =>
  waiting !== null && waiting.for !== "Connect";

/** The one that the page says, and does not leave to the mark on the button. */
export const requestOf = ({ quiet, waiting }: State): Request | undefined =>
  isRequest(waiting) && waiting.id !== quiet ? waiting : undefined;

/** Whether the wallet opens by a press on the page, and by nothing else that the person can do. */
export const opensHere = ({ shows }: Pick<Waiting, "shows">, system: Device["system"]): boolean =>
  shows?._tag === "Window" || (shows?._tag === "App" && system !== "other");

/** Whether a link opens the app of the wallet that is asked. */
const hasLink = ({ waiting }: State): boolean => {
  const shows = waiting?.shows;
  return shows?._tag === "App" || (shows?._tag === "Code" && shows.hasLink);
};

/** Whether that link has come with this state: a phone then opens the app. */
export const hasNewLink = (before: State, now: State): boolean =>
  hasLink(now) && (before.waiting?.id !== now.waiting?.id || !hasLink(before));
