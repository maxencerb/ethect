/** What the layer keeps, and what its parts read of it. */
import type { Connection, Wallets } from "@ethect/core";
import type { Panel, State } from "./data.ts";
import { heldOf } from "./reading.ts";
import type { Told } from "./service.ts";

/** A button of the page, a list, or what says that the wallet waits. */
export interface Place {
  readonly element: Element;
  readonly what: "Button" | "List" | "Request";
  /** The panel it has open, as it last said. */
  readonly panel: Panel | null;
  /** The panel that it was told to open, until it says that it did. */
  readonly opening: Panel | null;
  /** Its panel was opened for a program, which waits for what the person does there. */
  readonly isAwaited: boolean;
  /** One for each place: it is what tells two of them apart. */
  readonly tell: (told: Told) => void;
}

export interface Kept {
  readonly state: State;
  /**
   * What the page shows for the wallet that waits, with what it does, and the text of its code. The
   * state only says that it is there.
   */
  readonly shown: Wallets.Shown | undefined;
  /** The wallet that `state.moving` is about. */
  readonly mover: string | undefined;
  /** In the order they came on the page. */
  readonly places: ReadonlyArray<Place>;
}

/** A state with a part of it changed. */
export const changed = (state: State, change: Partial<State>): State =>
  Object.assign({}, state, change);

const isOn = (connection: Connection.State, wallet: string) =>
  connection._tag === "Connected" && connection.wallet === wallet;

/**
 * The same, with the connection there is now. What the connection answers is not kept beside it: a wallet
 * that is connected was picked, and a network that it is on is not on its way. Why one did not connect
 * is over once a wallet is asked again.
 */
export const settled = (
  now: Kept,
  connection: Connection.State,
  profile: State["profile"],
): Kept => {
  const { mover, state } = now;
  const account = heldOf(connection);
  const isMoved =
    account?.wallet !== mover ||
    (connection._tag === "Connected" && connection.chainId === state.moving?.chainId);
  const isOver =
    state.picked !== null &&
    (isOn(connection, state.picked.wallet) ||
      // the app asks a wallet itself: that one waits, and is what there is to say
      (state.picked.failure !== null && connection._tag === "Connecting"));
  const next = changed(state, {
    connection,
    profile,
    picked: isOver ? null : state.picked,
    moving: isMoved ? null : state.moving,
  });
  const isSame = (Object.keys(next) as ReadonlyArray<keyof State>).every(
    (key) => next[key] === state[key],
  );
  return isSame ? now : { ...now, state: next };
};
