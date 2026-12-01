/** Methods of one's own: a definition with positional params, one with params by name, an overload. */
import { Method } from "@ethect/core/rpc";
import { Schema } from "effect";

export const version = Method.make()("acme_version", [], Schema.String);
export const balanceAt = Method.make<[account: unknown, height?: unknown]>()(
  "acme_balanceAt",
  [Schema.String, Schema.optionalKey(Schema.Number)],
  Schema.Number,
);
export const configure = Method.makeByName<[options: unknown]>()(
  "acme_configure",
  Schema.Struct({ verbose: Schema.Boolean }),
  Schema.Null,
);

const full = Schema.Literal(true);
const hashes = Schema.optionalKey(Schema.Literal(false));
export const pending = Method.overload(
  Method.make<[full: unknown]>()("acme_pending", [full], Schema.Array(Schema.Number)),
  Method.make<[full?: unknown]>()("acme_pending", [hashes], Schema.Array(Schema.String)),
);
export const hashesOf = pending();
export const called = version();
