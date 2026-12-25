import { NodeServices } from "@effect/platform-node";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import { cast, KEY, opened, PASSWORD } from "./kit.ts";

describe("a keystore of Foundry", { timeout: 60_000 }, () => {
  it.live("is opened", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "ethect-keystore-" });
      const password = `--unsafe-password=${PASSWORD}`;
      yield* cast(home, "import", "theirs", "-k", home, "--private-key", KEY, password);
      const theirs = yield* fs.readFileString(`${home}/theirs`);
      assert.strictEqual(yield* opened(theirs), KEY);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
