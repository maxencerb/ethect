/**
 * What an editor lists after `Tx.` is the first line of each comment: it opens with the kind of the
 * export, or with a verb that says what it does. An export added to one of these modules without
 * either fails here.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assert, describe, it } from "@effect/vitest";
import { Context, Layer } from "effect";
import { Call, Connection, Signer, Transport, Tx } from "../src/index.ts";

const source = (path: string) => fileURLToPath(new URL(`../src/${path}`, import.meta.url));

/** The file that declares what `file` exports as `name`, and its name there. */
const declared = (file: string, name: string): readonly [text: string, name: string] => {
  const text = readFileSync(file, "utf8");
  for (const [, names, from] of text.matchAll(/^export \{([^}]*)\} from "([^"]+)"/gm)) {
    for (const each of names!.split(",")) {
      const [original, alias = original] = each.trim().split(" as ");
      if (alias === name) return declared(resolve(dirname(file), from!), original!);
    }
  }
  return [text, name];
};

/** The start of the comment of an export. */
const opening = (file: string, name: string): string => {
  const [text, original] = declared(file, name);
  const at = text.search(new RegExp(`^export (?:const|class) ${original}\\b`, "m"));
  const before = text.slice(0, at).trimEnd();
  if (at === -1 || !before.endsWith("*/")) return "";
  return before
    .slice(before.lastIndexOf("/**") + 3, -2)
    .replace(/^\s*\* ?/gm, "")
    .trim();
};

const modules = {
  Call: [Call, "call/Call.ts"],
  Connection: [Connection, "wallets/Connection.ts"],
  Signer: [Signer, "signer/Signer.ts"],
  Transport: [Transport, "transport/Transport.ts"],
  Tx: [Tx, "tx/Tx.ts"],
} as const;

// A module inside a module, whose own comment is that of its file.
const nested = new Set(["Signer.Estimate"]);

const all = Object.entries(modules).flatMap(([module, [exports, path]]) =>
  Object.entries(exports).map(([name, value]) => ({
    name: `${module}.${name}`,
    value: value as unknown,
    opening: opening(source(path), name),
  })),
);

const named = (names: ReadonlyArray<string>) => all.filter(({ name }) => names.includes(name));

describe("the first line of a comment, in the list an editor shows", () => {
  it("opens with a kind, or with a verb", () => {
    const kinds =
      /^(?:Error|Layer|List|Options?|Reference|Schema|Service|Transport|Wrap): |^[A-Z][a-z]+s (?!are|is)/;
    const silent = all.filter(({ name, opening }) => !nested.has(name) && !kinds.test(opening));
    assert.deepStrictEqual(silent, []);
  });

  it("says Error for an error class, Layer for a layer, Service for a service", () => {
    const kindOf = (value: unknown) => {
      if (typeof value === "function" && value.prototype instanceof Error) return "Error";
      if (Layer.isLayer(value)) return "Layer";
      if (Context.isKey(value) && Context.isReference(value)) return "Reference";
      if (Context.isKey(value)) return "Service";
      return undefined;
    };
    const told = all.flatMap(({ name, value, opening }) => {
      const kind = kindOf(value);
      return kind === undefined ? [] : [{ name, kind, said: opening.split(":")[0] }];
    });
    assert.isAbove(told.length, 12);
    assert.deepStrictEqual(
      told.filter(({ kind, said }) => kind !== said),
      [],
    );
  });

  it("says Option for what is said around a verb, and for what changes a call", () => {
    const options = named([
      ...["block", "blockOverride", "fresh", "from", "gas", "stateOverride"].map(
        (name) => `Call.${name}`,
      ),
      "Call.unbatched",
      "Call.uncached",
      ...["batch", "capabilities", "confirmations", "fields", "from", "value"].map(
        (name) => `Tx.${name}`,
      ),
    ]);
    assert.strictEqual(options.length, 14);
    for (const { name, opening } of options) assert.match(opening, /^Option: /, name);
  });

  it("says Layer for a function that gives one", () => {
    const layers = named([
      ...["batching", "caching", "reader"].map((name) => `Call.${name}`),
      "Connection.layer",
      ...["all", "connected", "fromSign", "make", "privateKey", "wallet"].map(
        (name) => `Signer.${name}`,
      ),
      ...["bare", "bareChains", "chains", "layer"].map((name) => `Transport.${name}`),
    ]);
    assert.strictEqual(layers.length, 14);
    for (const { name, opening } of layers) assert.match(opening, /^Layer: /, name);
  });

  it("says what the verb to start with does, and how it is written", () => {
    const [send] = named(["Tx.send"]);
    assert.match(send!.opening, /^Sends calls and waits until they are in a block: `Tx\.send\(/);
  });
});
