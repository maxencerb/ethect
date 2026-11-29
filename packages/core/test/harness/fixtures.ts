import { readdirSync, readFileSync } from "node:fs";
import { Schema } from "effect";
import type { Method } from "../../src/rpc.ts";

const specification = new URL("../fixtures/execution-apis/", import.meta.url);
const clients = new URL("../fixtures/clients/", import.meta.url);

/** A recorded exchange with a node: one request and its response. */
export interface Exchange {
  /** `<folder>/<file>`, to name the test. */
  readonly name: string;
  readonly request: { readonly method: string; readonly params?: ReadonlyArray<unknown> };
  readonly response: { readonly result?: unknown; readonly error?: unknown };
}

// A file holds requests on `>>` lines, each followed by its response on a `<<` line.
const recorded = (root: URL, keep: (folder: string) => boolean): ReadonlyArray<Exchange> =>
  readdirSync(root)
    .filter(keep)
    .flatMap((folder) =>
      readdirSync(new URL(`${folder}/`, root)).flatMap((file) => {
        const lines = readFileSync(new URL(`${folder}/${file}`, root), "utf8").split("\n");
        const json = (mark: string) =>
          lines.filter((line) => line.startsWith(mark)).map((line) => JSON.parse(line.slice(3)));
        const responses = json("<< ");
        return json(">> ").map((request, index) => ({
          name: `${folder}/${file}`,
          request,
          response: responses[index],
        }));
      }),
    );

/**
 * The exchanges recorded in the execution-apis test suite, one folder per
 * method, for the methods whose name starts with `prefix`.
 */
export const exchanges = (prefix: string): ReadonlyArray<Exchange> =>
  recorded(specification, (method) => method.startsWith(prefix));

/**
 * The exchanges recorded from real nodes by `test/integration`, one folder per
 * client: the answers that once did not decode, and those that settle what a
 * client really sends.
 */
export const fromClients = (): ReadonlyArray<Exchange> => recorded(clients, () => true);

/** The methods of the given namespaces, by wire name, with every variant of an overloaded one. */
export const definitions = (
  ...namespaces: ReadonlyArray<object>
): ReadonlyMap<string, ReadonlyArray<Method.Any>> => {
  const variants = new Map<string, ReadonlyArray<Method.Any>>();
  for (const definition of namespaces.flatMap((namespace) => Object.values(namespace))) {
    if (typeof definition !== "function" || !("method" in definition)) continue;
    variants.set(definition.method, "variants" in definition ? definition.variants : [definition]);
  }
  return variants;
};

/** The first variant whose params accept the recorded request's. */
export const variantFor = (variants: ReadonlyArray<Method.Any>, params: unknown) =>
  variants.find(
    (variant) =>
      Schema.decodeUnknownResult(variant.params as Schema.Codec<unknown>)(params)._tag ===
      "Success",
  );

const isObject = (value: unknown): value is { readonly [key: string]: unknown } =>
  typeof value === "object" && value !== null;

/**
 * The paths of what `recorded` holds and `written` lacks, `written` being what
 * a schema made of `recorded` by reading it and writing it back. A `null` may
 * go, since it says nothing, and a key may change case, as an address does.
 */
export const lost = (recorded: unknown, written: unknown, path = "$"): ReadonlyArray<string> => {
  if (!isObject(recorded)) return [];
  if (!isObject(written)) return [path];
  const keys = new Map(Object.keys(written).map((key) => [key.toLowerCase(), key]));
  return Object.entries(recorded).flatMap(([key, value]) => {
    const kept = keys.get(key.toLowerCase());
    if (kept === undefined) return value === null ? [] : [`${path}.${key}`];
    return lost(value, written[kept], `${path}.${key}`);
  });
};
