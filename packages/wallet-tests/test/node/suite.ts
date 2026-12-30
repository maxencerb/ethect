/** The suite, on a wallet that runs in Node. */
// The extensions are downloaded by their tests. These ones ask no other machine.
import "../../../core/test/harness/offline.ts";
import { Effect } from "effect";
import type { TestContext } from "@effect/vitest";
import { run } from "../../src/node/run.ts";
import type { NodeWallet } from "../../src/node/Wallet.ts";
import * as Expected from "../../src/suite/expected.ts";
import { type Name, scenarios } from "../../src/suite/scenarios.ts";

/** What takes a browser: a page that finds the wallet, one with a password, and a window left open. */
const IN_A_BROWSER: ReadonlyArray<Name> = ["discovery", "locked", "lockedReturn", "late"];

export const names = (Object.keys(scenarios) as ReadonlyArray<Name>).filter(
  (name) => !IN_A_BROWSER.includes(name),
);

/** What it does is what the extension does, but for what it says it does not. */
export const same = ({ expect }: TestContext, wallet: NodeWallet, name: Name) =>
  Effect.gen(function* () {
    expect(yield* run(wallet, name)).toEqual({
      ...Expected.of(wallet.real, name),
      ...wallet.differs[name]?.facts,
    });
  });
