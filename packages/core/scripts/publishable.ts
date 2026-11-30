/**
 * Refuses to publish `@ethect/core` while part of its API is a stub: a function that fails with
 * "not implemented yet". `prepublishOnly` runs it before the build.
 *
 *   node scripts/publishable.ts [list]
 *
 * The stubs are the names in `apps/docs/scripts/pending.json`, the list the documentation's
 * coverage gate skips. Empty or missing, everything is built and the script does nothing.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The list of the repository, from its root. */
const PENDING = "apps/docs/scripts/pending.json";

/** Why the package cannot be published with this list, or `undefined` when it can. */
const refusal = (list: string, name: string): string | undefined => {
  if (!existsSync(list)) return undefined;
  const names: unknown = JSON.parse(readFileSync(list, "utf8"));
  if (!Array.isArray(names)) return `${name} is not a list of names`;
  if (names.length === 0) return undefined;
  const still = names.length === 1 ? "1 name is" : `${names.length} names are`;
  return `${still} still pending in ${name}: each is a function that is not built yet`;
};

const given = process.argv[2];
const reason =
  given === undefined
    ? refusal(fileURLToPath(new URL(`../../../${PENDING}`, import.meta.url)), PENDING)
    : refusal(given, given);
if (reason !== undefined) {
  console.error(`@ethect/core is not published: ${reason}.`);
  process.exitCode = 1;
}
