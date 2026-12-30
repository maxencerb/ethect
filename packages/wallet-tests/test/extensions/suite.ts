/** The suite, on a wallet that is a browser extension. */
import { NodeServices } from "@effect/platform-node";
import { layer } from "@effect/vitest";
import { Context, Effect, Layer } from "effect";
import { prepare, type Ready } from "../../src/extension/Browser.ts";
import type { Extension } from "../../src/extension/Extension.ts";
import { bundle, run } from "../../src/extension/run.ts";
import { PHRASE } from "../../src/suite/chains.ts";
import * as Expected from "../../src/suite/expected.ts";
import * as Results from "../../src/suite/results.ts";
import type { Facts } from "../../src/suite/Scenario.ts";
import { type Name, scenarios } from "../../src/suite/scenarios.ts";

/** What the tests of a wallet share: the wallet set up, and the page of the app. */
class Prepared extends Context.Service<
  Prepared,
  { readonly ready: Ready; readonly script: string }
>()("@ethect/wallet-tests/test/extensions/Prepared") {}

const names = Object.keys(scenarios) as ReadonlyArray<Name>;

/**
 * How long a scenario may take, in milliseconds. It is longer on a runner of GitHub, which has a few
 * slow cores: in five nights of December 2026 the slowest one, on MetaMask, took 39 to 69 seconds.
 * With all of them at the limit, the job still ends within its half hour.
 */
const LIMIT = process.env["GITHUB_ACTIONS"] === undefined ? 90_000 : 150_000;

/** Runs every scenario on a wallet, each in a browser and on chains of its own. */
export const extension = (file: string, wallet: Extension) => {
  const prepared = Layer.effect(Prepared)(
    Effect.all({ ready: prepare(wallet, PHRASE), script: bundle }),
  );
  layer(Layer.provideMerge(prepared, NodeServices.layer), {
    // Downloads the wallet and sets it up, the first time.
    timeout: "4 minutes",
    concurrent: true,
    excludeTestServices: true,
  })(`${wallet.name} ${wallet.release.version}`, (it) => {
    const found = new Map<Name, Facts>();
    for (const name of names) {
      it.effect(
        scenarios[name].title,
        ({ expect }) =>
          Effect.gen(function* () {
            const { ready, script } = yield* Prepared;
            const facts = yield* run(ready, script, name);
            expect(facts).toEqual(Expected.of(wallet.differs, name));
            found.set(name, facts);
          }),
        LIMIT,
      );
    }
    it.effect(
      "is what the documentation says of it",
      (context) => {
        // Some were left out, or failed and said so: there is nothing whole to compare.
        if (found.size < names.length) return Effect.sync(() => context.skip());
        const tested = { ...wallet, version: wallet.release.version };
        return Results.match(context, file, tested, found);
      },
      { concurrent: false },
    );
  });
};
