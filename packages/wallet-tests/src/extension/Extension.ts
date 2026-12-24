/**
 * What the tests know of a wallet that is a browser extension: where it is released, and how it is
 * used.
 */
import type { BrowserContext, Locator, Page } from "playwright";
import type { Contract, Release } from "./Cache.ts";
import type { Differences } from "../suite/expected.ts";
import type { NodeOf, Route } from "./Network.ts";

/** The browser a wallet is used in. */
export interface Browser {
  readonly context: BrowserContext;
  /** The address of a page of the extension. */
  readonly url: (path: string) => string;
}

/**
 * How a person uses the wallet: a script for Playwright. Its windows are pages of the browser,
 * opened as tabs, since a browser without a screen shows no popup.
 */
export interface Hands {
  readonly unlock: (password: string) => Promise<void>;
  readonly lock: () => Promise<void>;
  /** Picks an account, by its place in the phrase. */
  readonly pick: (account: 0 | 1) => Promise<void>;
  /** Looks for a prompt, and answers it when there is one. Called again and again. */
  readonly answer: (answer: "yes" | "no") => Promise<void>;
  /** Waits for the wallet to be done with what was answered, when the app must not go on before. */
  readonly settled?: () => Promise<void>;
}

export interface Extension {
  /** The reverse domain name it announces (EIP-6963). */
  readonly id: string;
  readonly name: string;
  readonly release: Release;
  /** The nodes it uses for the chains it knows. */
  readonly nodeOf: NodeOf;
  /** What else it needs of its servers to work as it does for its users. */
  readonly routes?: ReadonlyArray<Route>;
  /** The contracts it counts on, on Base. */
  readonly contracts?: ReadonlyArray<Contract>;
  /** What it does its own way. */
  readonly differs: Differences;
  /** Sets the wallet up with a phrase and a password, with its first two accounts. */
  readonly setUp: (browser: Browser, phrase: string, password: string) => Promise<void>;
  readonly hands: (browser: Browser) => Hands;
}

/** An element by its `data-testid`. */
export const byTestId = (page: Page, id: string) => page.locator(`[data-testid="${id}"]`).first();

/** Whether an element shows up within a time, in milliseconds. */
export const shows = (element: Locator, timeout: number): Promise<boolean> =>
  element.waitFor({ timeout }).then(
    () => true,
    () => false,
  );

/** Clicks the first of these that can be clicked now, and says whether there was one. */
export const clickAny = async (page: Page, ids: ReadonlyArray<string>): Promise<boolean> => {
  for (const id of ids) {
    const button = byTestId(page, id);
    if ((await button.isVisible()) && (await button.isEnabled())) {
      await button.click({ timeout: 2_000 });
      return true;
    }
  }
  return false;
};
