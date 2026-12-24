import { Schema } from "effect";

/** What an app or a wallet says of itself. The other side shows it, and nobody has checked it. */
export interface Metadata {
  readonly name: string;
  readonly description: string;
  /** The address of the site. A wallet shows it, and warns when it is not the one it expects. */
  readonly url: string;
  readonly icons: ReadonlyArray<string>;
  /** How a phone opens it: `"wallet://"`, `"https://wallet.example"`. */
  readonly redirect?: { readonly native?: string; readonly universal?: string };
}

/** As it is kept in a store. */
export const Metadata: Schema.Codec<Metadata> = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  url: Schema.String,
  icons: Schema.Array(Schema.String),
  redirect: Schema.optionalKey(
    Schema.Struct({
      native: Schema.optionalKey(Schema.String),
      universal: Schema.optionalKey(Schema.String),
    }),
  ),
});
