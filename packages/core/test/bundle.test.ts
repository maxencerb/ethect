import { assert, describe, it } from "@effect/vitest";
import { runInNewContext } from "node:vm";
import { bundled, bundling, entry } from "./harness/bundled.ts";

const entries = [
  "index",
  "coinbase",
  "ens",
  "erc4337",
  "mnemonic",
  "op-stack",
  "rpc",
  "safe",
  "siwe",
  "testing",
].map(entry);

// What the build itself does. What a module ships is in the folder of its tests.
describe("bundle", bundling, () => {
  it("an application that imports nothing ships zero bytes", async () => {
    const forEffects = entries.map((from) => `import ${from};`).join("\n");
    const unused = entries.map((from, index) => `import * as Entry${index} from ${from};`);
    assert.strictEqual(await bundled(forEffects), "");
    assert.strictEqual(await bundled(unused.join("\n")), "");
  });

  it("an application ships what it uses, and nothing a module defines beside it", async () => {
    const code = await bundled(
      `import { Address } from ${entry("index")}; console.log(Address.zero);`,
    );
    assert.include(code, `"0x0000000000000000000000000000000000000000"`);
    // not one schema, error class or service of the library, so nothing of Effect either
    assert.notInclude(code, "effect");
    assert.isBelow(code.length, 300);
  });

  it("a definition nobody uses takes with it what its arguments spread and read", async () => {
    const modules = {
      probe: `import { Schema } from "effect";
        const texts = { low: ["nonce too low"], known: ["already known"] };
        const words = (texts) => new RegExp(texts.join("|"));
        const base = { hash: Schema.String };
        export const Pending = Schema.Struct({ ...base, place: Schema.Null });
        const minedFields = { ...base, place: Schema.Number };
        export const Mined = Schema.Struct(minedFields);
        export const low = words(texts.low);
        export const named = new Map([["low", words(texts.low)]]);
        export const zero = "0x00";`,
    };
    const unused = await bundled(`import { zero } from "probe"; console.log(zero);`, { modules });
    for (const gone of ["Schema", "texts", "RegExp", "hash", "place"]) {
      assert.notInclude(unused, gone);
    }
    const used = await bundled(
      `import { low, named } from "probe"; globalThis.probed = [low, named.get("low")].join();`,
      { modules },
    );
    assert.notInclude(used, "Schema");
    const context: { probed?: string } = {};
    runInNewContext(used, context);
    assert.strictEqual(context.probed, "/nonce too low/,/nonce too low/");
  });

  it("an application ships a constant and no error class beside it, even one that is a Schema", async () => {
    // A module as the package writes one: a constant, and an error class that is its own Schema.
    // The base of the class reads `Schema.String` and `Schema.Literals`: marked pure, the call
    // would still have them read, and Schema would ship. The build wraps the base, so it does not.
    const modules = {
      probe: `import { Schema } from "effect";
        export const zero = "0x0000000000000000000000000000000000000000";
        export class ProbeError extends Schema.TaggedError<ProbeError>()("ProbeError", {
          reason: Schema.Struct({ _tag: Schema.Literals(["Refused", "Lost"]) }),
          message: Schema.String,
        }) {
          constructor(fields: { readonly reason: { readonly _tag: "Refused" | "Lost" }; readonly message: string }) {
            super(fields, { disableChecks: true });
          }
        }`,
    };
    const constant = await bundled(`import { zero } from "probe"; console.log(zero);`, { modules });
    assert.include(constant, `"0x0000000000000000000000000000000000000000"`);
    assert.notInclude(constant, "effect");
    assert.notInclude(constant, "Schema");
    // So in the package: `Tx.isOutcome` is defined beside the error classes of `Tx`
    const outcome = await bundled(
      `import { Tx } from ${entry("index")}; console.log(Tx.isOutcome);`,
    );
    assert.include(outcome, "isOutcome");
    assert.notInclude(outcome, "Schema");
    assert.notInclude(outcome, "class");
    // Used, the class ships whole, and it is still a class whose base is its Schema.
    const using = `import { Schema } from "effect";
      import { ProbeError } from "probe";
      const error = new ProbeError({ reason: { _tag: "Lost" }, message: "The socket closed" });
      globalThis.probed = JSON.stringify({
        tag: error._tag,
        message: error.message,
        isError: error instanceof Error,
        encoded: Schema.encodeUnknownSync(ProbeError)(error),
        decoded: Schema.decodeUnknownSync(ProbeError)({ _tag: "ProbeError", reason: { _tag: "Refused" }, message: "No" }) instanceof ProbeError,
      });`;
    const code = await bundled(using, { modules, external: false });
    assert.include(code, "ProbeError");
    // run in a context of its own, Effect bundled with it
    const context: { probed?: string } = {};
    runInNewContext(code, context);
    assert.deepStrictEqual(JSON.parse(context.probed ?? "null"), {
      tag: "ProbeError",
      message: "The socket closed",
      isError: true,
      encoded: { _tag: "ProbeError", reason: { _tag: "Lost" }, message: "The socket closed" },
      decoded: true,
    });
  });

  it("the build takes each Effect module from its own path, and none for types alone", async () => {
    // esbuild keeps every export of a namespace taken from the `effect` barrel
    const modules = {
      probe: `import { Array as Arr, Effect, Option, pipe, type Scope } from "effect";
        export const first = (scope: Scope.Scope) => pipe(Arr.head([scope]), Effect.fromOption);
        export const none: Option.Option<never> = undefined as never;`,
    };
    const code = await bundled(`import { first } from "probe"; console.log(first);`, { modules });
    assert.include(code, `import * as Arr from "effect/Array";`);
    assert.include(code, `import * as Effect from "effect/Effect";`);
    assert.include(code, `import { pipe } from "effect/Function";`);
    // a type, and a namespace read for its types only, are not imported
    assert.notInclude(code, "effect/Scope");
    assert.notInclude(code, "effect/Option");
    assert.notInclude(code, `from "effect";`);
  });
});
