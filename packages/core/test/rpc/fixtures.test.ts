import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { RpcError } from "../../src/index.ts";
import * as Fixtures from "../harness/fixtures.ts";
import { methods } from "../harness/namespaces.ts";

// What geth-style clients really exchange, recorded by the execution-apis
// suite: every request must be one our params schema can express, and every
// result one our result schema reads. Nothing recorded may go missing on its
// way through a schema: that pins the name of every field, the optional ones
// too, to something other than the schema that declares it.
describe("execution-apis fixtures", () => {
  it.effect.each(["eth_", "net_", "txpool_", "debug_"].flatMap(Fixtures.exchanges))(
    "$name",
    ({ request, response }) =>
      Effect.gen(function* () {
        const variants = methods.get(request.method);
        assert.isDefined(variants, `no definition for ${request.method}`);
        const recorded = request.params ?? [];
        const variant = Fixtures.variantFor(variants!, recorded);
        // a request made to be refused need not be expressible
        if (variant === undefined) return assert.isDefined(response.error, "params not accepted");
        const params = variant.params as Schema.Codec<unknown>;
        const sent = yield* Schema.encodeEffect(params)(
          yield* Schema.decodeUnknownEffect(params)(recorded),
        );
        assert.deepStrictEqual(Fixtures.lost(recorded, sent), [], "params left out of the request");

        if (response.error !== undefined) {
          return assert.strictEqual(RpcError.fromWire(response.error as never)._tag, "RpcError");
        }
        // what was read can be written back, as a mock node would
        const result = variant.result as Schema.Codec<unknown>;
        const written = yield* Schema.encodeEffect(result)(
          yield* Schema.decodeUnknownEffect(result)(response.result),
        );
        assert.deepStrictEqual(Fixtures.lost(response.result, written), [], "fields not read");
      }),
  );
});
