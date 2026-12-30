// What the landing page (`index.mdx`) imports, in one line:
//
//   import { Anatomy, Closing, Compare, Entries, LandingFooter, Runs, Section, Starts, Status, Wallet } from '~/components/landing';
//
// A figure (`Wallet`, `Starts`, `Anatomy`, `Runs`, `Entries`, `Status`, `Closing`) has its Markdown in
// `landing/content.ts` (`landingMarkdown`), so `/index.md` holds what the page shows.
export { default as Anatomy } from "./landing/Anatomy.astro";
export { default as Closing } from "./landing/Closing.astro";
export { default as Compare } from "./landing/Compare.astro";
export { default as Entries } from "./landing/Entries.astro";
export { default as LandingFooter } from "./landing/LandingFooter.astro";
export { default as Runs } from "./landing/Runs.astro";
export { default as Section } from "./landing/Section.astro";
export { default as Starts } from "./landing/Starts.astro";
export { default as Status } from "./landing/Status.astro";
export { default as Wallet } from "./landing/Wallet.astro";
