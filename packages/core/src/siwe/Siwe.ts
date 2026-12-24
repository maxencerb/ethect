/**
 * Sign in with Ethereum (EIP-4361): an account proves to a server who it is, by
 * signing a message that names the site and holds a nonce the server chose.
 *
 * ```text
 * server    Siwe.nonce                     a nonce, used once
 * browser   Siwe.signIn(fields)            the message, signed by the `Signer` in context
 *           Siwe.connect(wallet, fields)   the same, in the prompt that connects the wallet
 * server    Siwe.verify(signed, expected)  who signed in, or the rule that failed
 * ```
 *
 * Each side is used alone, and ships nothing of the other. `make` and `parse`
 * are the message itself, for a program that is neither.
 */
import type { DateTime } from "effect";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type { SignerError, SignerRejected } from "../signer/errors.ts";
import type { SiweMalformed } from "./errors.ts";

export { connect } from "./connect.ts";
export {
  SiweMalformed as Malformed,
  SiweNoncesError as NoncesError,
  SiweRefused as Refused,
} from "./errors.ts";
export { make, parse, parseResult } from "./message.ts";
export { nonce, Nonces, noncesInMemory } from "./nonces.ts";
export { signedSchema } from "./signed.ts";
export { signIn } from "./signIn.ts";
export { verify } from "./verify.ts";

/**
 * What a sign-in message says. `Siwe.make` writes it, and fails on what EIP-4361 does not allow.
 */
export interface Fields {
  /**
   * The host that asks, with its port when it has one: `location.host`. Wallets compare it with the
   * page.
   */
  readonly domain: string;
  /** The account that signs in. */
  readonly address: Address.Address;
  /** What the user signs in to: `location.origin`, or the URL of a page. */
  readonly uri: string;
  /** The chain of the session. The account of a contract wallet is looked up on it. */
  readonly chainId: number;
  /** The nonce the server gave: 8 letters and digits or more. */
  readonly nonce: string;
  /** A sentence for the user, on one line, in the characters a URL is written with, and spaces. */
  readonly statement?: string | undefined;
  /** When the message was made. Default: now, by the `Clock`. */
  readonly issuedAt?: DateTime.DateTime | undefined;
  /** From when the message is refused. */
  readonly expirationTime?: DateTime.DateTime | undefined;
  /** Until when the message is refused. */
  readonly notBefore?: DateTime.DateTime | undefined;
  /** An id of your own for the request. It holds no space and no slash. */
  readonly requestId?: string | undefined;
  /** URIs the user is shown. A ReCap is the last of them: see `Recap`. */
  readonly resources?: ReadonlyArray<string> | undefined;
  /** The scheme of the site. A message without one is for `https`. */
  readonly scheme?: string | undefined;
}

/** A sign-in message: what it says, and the text that says it. */
export interface Message extends Fields {
  /** The text a wallet signs, byte for byte. */
  readonly text: string;
  readonly version: "1";
  readonly issuedAt: DateTime.Utc;
  readonly expirationTime?: DateTime.Utc;
  readonly notBefore?: DateTime.Utc;
}

/** A sign-in message and its signature: what a browser sends to the server. Plain data. */
export interface Signed {
  /** The text that was signed. */
  readonly message: string;
  readonly signature: Hex.Hex;
}

/** Everything `Siwe.signIn` and `Siwe.connect` can fail with. */
export type Failure = SiweMalformed | SignerRejected | SignerError;

/**
 * What a server expects of a sign-in. A rule that is left out is not checked. One that is there
 * is, whatever it holds: `undefined`, from a setting that is missing or a session that is over,
 * refuses every message.
 */
export interface Expected {
  /**
   * The host of your site, with its port when it has one. It comes from your settings, never from
   * the request.
   */
  readonly domain: string;
  /** What the user signs in to. */
  readonly uri?: string;
  /** The scheme of your site. A message without one is for `https`. */
  readonly scheme?: string;
  /** The account, when it is known: an account of yours that confirms an action. */
  readonly address?: Address.Address;
  /** The chain of the session. */
  readonly chainId?: number;
  /** The whole sentence the user read, the words of a ReCap included. */
  readonly statement?: string;
}
