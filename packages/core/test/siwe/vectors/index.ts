/**
 * The test vectors of the reference implementation of EIP-4361, `spruceid/siwe`, as they are in
 * its folder `test` at commit 911f6f2 (Apache-2.0 or MIT: `LICENSE-MIT` is its notice).
 */
import { readFileSync } from "node:fs";

/** What the reference writes a message from: its fields, where a missing one can be `null`. */
export interface Fields {
  readonly scheme?: string | null;
  readonly domain: string;
  readonly address: string;
  readonly statement?: string;
  readonly uri: string;
  readonly version: string;
  readonly chainId: number;
  readonly nonce: string;
  readonly issuedAt: string;
  readonly expirationTime?: string;
  readonly notBefore?: string;
  readonly requestId?: string;
  readonly resources?: ReadonlyArray<string>;
}

/** A signed message, and what it is checked against. */
export interface Verified extends Fields {
  readonly signature: `0x${string}`;
  readonly time?: string;
  readonly matchNonce?: string;
  readonly domainBinding?: string;
}

const read = <A>(name: string): ReadonlyArray<readonly [name: string, A]> =>
  Object.entries(
    JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), "utf8")) as Record<
      string,
      A
    >,
  );

export const positive = read<{ readonly message: string; readonly fields: Fields }>(
  "parsing_positive",
);
export const negative = read<string>("parsing_negative");
export const verified = read<Verified>("verification_positive");
export const refused = read<Verified>("verification_negative");
