/**
 * A connection as text, for a cookie or local storage.
 *
 * ```text
 * connected, reconnecting   {"v":1,"wallet":"io.metamask","accounts":["0x…"],"chainId":1}
 * anything else             {"v":1}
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
});

const read = Schema.decodeUnknownOption(Schema.fromJsonString(Stored));

/**
 * Writes the connection as text, for a cookie or local storage. The accounts are written in their
 * EIP-55 form.
 */
export const toJson = (state: State): string => {
  const connection = remembered(state);
  if (connection.status === "disconnected") return JSON.stringify({ v: 1 });
  const { wallet, accounts, chainId } = connection;
  return JSON.stringify({ v: 1, wallet, accounts: accounts.map(Address.checksum), chainId });
};

/**
 * Reads the connection a text holds. Never fails: what is not a state reads as disconnected, a
 * connection as `reconnecting`. The accounts are read in any case, lowercase as stored before as
 * well as checksummed.
 */
export const fromJson = (text: string | undefined): Disconnected | Reconnecting =>
  Option.match(read(text), {
    onNone: () => disconnected,
    onSome: ({ wallet, accounts, chainId }) => ({
      status: "reconnecting",
      wallet,
      accounts,
      chainId,
    }),
  });
