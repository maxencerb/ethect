/**
 * The code an app shows and a wallet scans:
 *
 * ```text
 * wc:<topic>@2?expiryTimestamp=<seconds>&relay-protocol=irn&symKey=<64 hex characters>
 * ```
 *
 * It holds the key of the pairing: whoever reads it can answer in the place of the wallet, for
 * the five minutes it lasts.
 */
import { Redacted, Result } from "effect";
import * as Hex from "effect/encoding/Hex";
import { WalletConnectError } from "./errors.ts";
import { keyOf } from "./hex.ts";
import * as Keys from "./keys.ts";
import { PROPOSAL_TTL } from "./messages.ts";

export interface Pairing {
  readonly topic: string;
  readonly key: Keys.Key;
  /** Seconds since 1970. */
  readonly expiry: number;
}

export const write = ({ topic, key, expiry }: Pairing): string =>
  `wc:${topic}@2?expiryTimestamp=${expiry}&relay-protocol=irn&symKey=${Hex.encode(Redacted.value(key))}`;

const invalid = (message: string) =>
  Result.fail(new WalletConnectError({ reason: { _tag: "InvalidUri" }, message }));

/**
 * Reads a code at a time given in seconds. The text itself is in no failure: it holds a key.
 */
export const read = (text: string, now: number): Result.Result<Pairing, WalletConnectError> => {
  const parts = /^wc:\/{0,2}([^@?]+)@(\d+)\/?\?(.*)$/.exec(text.trim());
  if (parts === null) return invalid(`This is no WalletConnect code: one starts with "wc:"`);
  const [, topic = "", version, query] = parts;
  if (version !== "2") {
    return invalid(
      `This is a code of WalletConnect version ${version}, which no longer exists: the app has to be updated`,
    );
  }
  const params = new URLSearchParams(query);
  const key = keyOf(params.get("symKey") ?? "");
  if (key === undefined)
    return invalid("This WalletConnect code has no key: it was cut or changed");
  if (topic.toLowerCase() !== Keys.topicOf(key)) {
    return invalid(
      "The key of this WalletConnect code is not the one of its topic: it was changed",
    );
  }
  const relay = params.get("relay-protocol");
  if (relay !== null && relay !== "irn") {
    return invalid(`This WalletConnect code is for a relay that is not known: "${relay}"`);
  }
  const written = Number(params.get("expiryTimestamp") ?? "");
  const expiry = Number.isSafeInteger(written) && written > 0 ? written : now + PROPOSAL_TTL;
  return expiry <= now
    ? invalid(
        "This WalletConnect code is too old: show a new one in the app, and scan that. If a new one is too old as well, one of the two clocks is wrong: that of this device, or that of the app's",
      )
    : Result.succeed({ topic: topic.toLowerCase(), key, expiry });
};
