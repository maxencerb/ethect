/**
 * A connection as text, for a cookie or local storage.
 *
 * ```text
 * connected, reconnecting   {"v":1,"wallet":"io.metamask","accounts":["0x…"],"chainId":1}
 *                           and "host":true when the page was inside that wallet
 * disconnected              {"v":1,"left":"io.metamask"} when the user left a wallet, or {"v":1}
 * connecting                as disconnected: a prompt is no connection
 * ```
 */
import { Option, Schema } from "effect";
import * as Address from "../../primitives/Address.ts";
import {
  type Disconnected,
  disconnected,
  type Reconnecting,
  remembered,
  type State,
} from "./state.ts";

const Stored = Schema.Struct({
  v: Schema.Literal(1),
  wallet: Schema.String,
  accounts: Schema.Array(Address.wireSchema),
  chainId: Schema.Number.check(
    Schema.isInt(),
    Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
  ),
  // Whatever else it is, the connection still reads.
  host: Schema.optional(Schema.Unknown),
});

const Left = Schema.Struct({ v: Schema.Literal(1), left: Schema.String });

const read = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Union([Stored, Left])));

/**
 * Writes the connection as text, for a cookie or local storage. The accounts are written in their
 * EIP-55 form.
 */
export const toJson = (state: State): string => {
  const connection = remembered(state);
  if (connection.status === "disconnected") {
    return JSON.stringify({ v: 1, left: connection.left });
  }
  const { wallet, accounts, chainId, host } = connection;
  return JSON.stringify({ v: 1, wallet, accounts: accounts.map(Address.checksum), chainId, host });
};

/**
 * Reads the connection a text holds. Never fails: what is not a state reads as disconnected, a
 * connection as `reconnecting`. The accounts are read in any case, lowercase as stored before as
 * well as checksummed.
 */
export const fromJson = (text: string | undefined): Disconnected | Reconnecting =>
  Option.match(read(text), {
    onNone: () => disconnected,
    onSome: (stored) =>
      "left" in stored
        ? { ...disconnected, left: stored.left }
        : {
            status: "reconnecting",
            wallet: stored.wallet,
            accounts: stored.accounts,
            chainId: stored.chainId,
            ...(stored.host === true && { host: true }),
          },
  });
