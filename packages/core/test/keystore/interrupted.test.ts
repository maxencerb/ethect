import { assert, describe, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { Keystore } from "../../src/index.ts";
import { isNight } from "../harness/night.ts";
import { residueOfInterrupts } from "../harness/residue.ts";
import { KEY, opened, PASSWORD, written } from "./kit.ts";

const secrets = [Buffer.from(KEY.slice(2), "hex"), Buffer.from(PASSWORD)];
const key = Redacted.make(KEY);
const password = Redacted.make(PASSWORD);

describe("a keystore that is interrupted leaves no key and no password in memory", () => {
  for (const [name, way, last] of [
    // past its first 20 steps, each run does the second of work that `encrypt` asks for
    ["encrypt", Keystore.encrypt(key, password), isNight ? Infinity : 20],
    ["decrypt, with scrypt", opened(JSON.stringify(written())), Infinity],
    ["decrypt, with PBKDF2", opened(JSON.stringify(written({ kdf: "pbkdf2" }))), Infinity],
  ] as const) {
    it.live(
      `${name}: at each of its steps`,
      () =>
        Effect.gen(function* () {
          const { steps, leaking } = yield* residueOfInterrupts<string, Keystore.Error, never>(
            way,
            secrets,
            last,
          );
          assert.isAtLeast(steps, 20);
          assert.deepStrictEqual(leaking, []);
        }),
      120_000,
    );
  }
});
