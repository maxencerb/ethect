/**
 * What a user and an app do together, and what came of it. A scenario is written once against
 * ethect's API, and run on every wallet: it gives facts, plain data a test compares with what
 * is declared for that wallet.
 */
import type { Connection, Signer, Transport, Call, Wallets } from "@ethect/core";
import type { Effect } from "effect";
import type { KeyValueStore } from "effect/persistence";
import type { Setting } from "./Setting.ts";
import type { User } from "./User.ts";

/** What a scenario found: only what JSON holds. */
export type Fact = string | number | boolean | ReadonlyArray<string>;
export type Facts = { readonly [name: string]: Fact };

/** What the app and the person at the wallet have. */
export type Services =
  | Wallets.Wallets
  | Connection.Connection
  | Signer.Signer
  | Signer.Sender
  | Transport.Transport
  | Call.Reader
  | KeyValueStore.KeyValueStore
  | Setting
  | User;

/** One load of the page: the app starts, does this, and is gone. */
export type Visit<F> = Effect.Effect<F, unknown, Services>;

export interface Scenario<F extends Facts = Facts> {
  readonly title: string;
  /** Between two visits, the page is loaded again. Their facts are put together. */
  readonly visits: ReadonlyArray<Visit<Facts>>;
  /** Only a type: what the visits find, together. */
  readonly found?: F;
}

/** A scenario of one visit. */
export const make = <F extends Facts>(title: string, visit: Visit<F>): Scenario<F> => ({
  title,
  visits: [visit],
});

/** A scenario where the page is loaded again halfway. */
export const reloading = <A extends Facts, B extends Facts>(
  title: string,
  before: Visit<A>,
  after: Visit<B>,
): Scenario<A & B> => ({ title, visits: [before, after] });
