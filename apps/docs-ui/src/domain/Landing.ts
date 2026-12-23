/**
 * What the landing page (`content/index.md`) is made of, as the Markdown plugin checks it: its
 * frontmatter, with the hero's copy (flat: the parser takes strings only), and its own islands. They are not the documentation
 * pages' (`domain/Page.ts`): a landing section has no place in a guide, nor a trace here.
 *
 * `pages/HomePage.ts` renders the same names.
 */
import { Schema } from "effect";

export const LandingFrontmatter = Schema.Struct({
  title: Schema.String,
  description: Schema.String,
  /** The hero's title. Its last words, after the first comma, are set apart: "Ethereum, on Effect." */
  hero: Schema.String,
  /** The line under it. */
  tagline: Schema.String,
});
export type LandingFrontmatter = typeof LandingFrontmatter.Type;

export const LandingIslands = {
  /** A chapter of the page: a kicker, a title with its `highlight` in colour, and what it holds. */
  Section: Schema.Struct({
    id: Schema.String,
    eyebrow: Schema.String,
    title: Schema.String,
    highlight: Schema.String,
  }),
  /** The parts of the transfer's `Effect` type, one picked at a time. */
  Anatomy: Schema.Struct({}),
  /** The interactive examples, a tab each. */
  Runs: Schema.Struct({}),
  /** Two programs side by side: a fence and a list for each. */
  Compare: Schema.Struct({}),
  /** The package's entry points. */
  Entries: Schema.Struct({}),
  /** The release, what is tested, what is in and what is not. */
  Status: Schema.Struct({}),
  /** A link as a button. */
  Action: Schema.Struct({ href: Schema.String, text: Schema.String }),
  /** The last call to start, with the install command. */
  Closing: Schema.Struct({}),
  /** The page's footer. */
  Footer: Schema.Struct({}),
} as const;
