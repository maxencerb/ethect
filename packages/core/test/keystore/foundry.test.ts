import { NodeServices } from "@effect/platform-node";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Redacted } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Keystore } from "../../src/index.ts";
import { ADDRESS, KEY, opened, PASSWORD } from "./kit.ts";

/**
 * What `cast wallet` prints. Its home is the folder of the test too: whatever it is asked, the
 * keystores of the person who runs the tests are out of its reach.
 */
const cast = (home: string, ...args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    return yield* spawner.string(
      ChildProcess.make("cast", ["wallet", ...args], { env: { HOME: home }, extendEnv: true }),
    );
  });

describe("a keystore of Foundry", { timeout: 60_000 }, () => {
  it.live("what cast wrote is opened, and what is written here cast opens", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "ethect-keystore-" });
      const password = `--unsafe-password=${PASSWORD}`;

      yield* cast(home, "import", "theirs", "-k", home, "--private-key", KEY, password);
      const theirs = yield* fs.readFileString(`${home}/theirs`);
      assert.strictEqual(yield* opened(theirs), KEY);

      const ours = yield* Keystore.encrypt(Redacted.make(KEY), Redacted.make(PASSWORD));
      yield* fs.writeFileString(`${home}/ours`, ours);
      const printed = yield* cast(home, "decrypt-keystore", "ours", "-k", home, password);
      assert.include(printed.toLowerCase(), KEY.slice(2));
      const args = ["--keystore", `${home}/ours`, "--password", PASSWORD];
      const address = yield* cast(home, "address", ...args);
      assert.strictEqual(address.trim().toLowerCase(), ADDRESS);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
