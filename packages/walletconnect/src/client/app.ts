import { Schema } from "effect";
import type * as Wallets from "@ethect/core/Wallets";

/** The app of a phone, which a person picks in a list as any other wallet. */
export type App = {
  /**
   * Its `id` in the list. Give it the reverse domain name that its extension announces, such as
   * `"me.rainbow"`: a person who has the extension then sees the wallet once.
   */
  readonly id: string;
  readonly name: string;
  readonly icon?: string;
  /**
   * What its links begin with, which its site gives: `"https://rnbwapp.com"`, `"wallet://"`. With
   * anything else, `http:` too, there is no link: the page has the code alone.
   */
  readonly link: string;
  /** Where a person who does not have it gets it. */
  readonly get?: Wallets.Get;
};

/** As it is kept in a store, with a code and with a session. */
export const App: Schema.Codec<App> = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  icon: Schema.optionalKey(Schema.String),
  link: Schema.String,
  get: Schema.optionalKey(
    Schema.Struct({
      ios: Schema.optionalKey(Schema.String),
      android: Schema.optionalKey(Schema.String),
      site: Schema.optionalKey(Schema.String),
    }),
  ),
});
