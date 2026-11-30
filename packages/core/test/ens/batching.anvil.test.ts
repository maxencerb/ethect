import { assert } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { Abi, Address, Call, Fn, type _ } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { Eth } from "../../src/rpc.ts";
import * as Compiled from "../fixtures/contracts/OffchainResolver.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import * as FakeHttp from "./fakeHttp.ts";

// Lookups made together, through the reader that merges reads into multicalls. These tests run
// once that reader is the default of `Call.Reader`: until then a read is one `eth_call`, and
// `lookups.test.ts` only says that each lookup is one read a reader may merge.
const batches = typeof Call.Reader.defaultValue().callMany === "function";

const configure = Fn.nonpayable<[urls: _, hops: _, sender: _, batched: _]>()("configure", {
  inputs: [Abi.array(Abi.string), Abi.uint256, Abi.address, Abi.bool],
});

/** A resolver on the node that makes `hops` offchain lookups for a record: none keeps it onchain. */
const resolverWith = (hops: number) =>
  Effect.gen(function* () {
    const [from] = yield* Eth.accounts();
    const resolver = yield* deploy(Compiled);
    const urls = ["https://gateway.test/{sender}/{data}"];
    const { data } = yield* Call.encode(
      configure.at(resolver)(urls, BigInt(hops), Address.zero, false),
    );
    yield* Eth.sendTransactionSync({ from: from!, to: resolver, data });
    return resolver;
  });

/**
 * The aggregator's code is placed on every request, without asking first whether it is
 * deployed: a fresh anvil has none, and the request that finds out is not what is counted here.
 */
const merging = () => Call.batching({ multicall: "deployless" });

anvil("lookups made together", (it) => {
  it.effect.skipIf(!batches)("ten lookups are one eth_call", () =>
    Effect.gen(function* () {
      const names = Ens.layer({ resolver: yield* resolverWith(0) }).pipe(
        Layer.provide(FakeHttp.none.layer),
        Layer.provide(merging()),
      );
      const counting = Counting.make();
      const lookups = Array.from({ length: 10 }, (_, index) => Ens.text(`name${index}.eth`, "url"));
      const found = yield* Effect.all(lookups, { concurrency: "unbounded" }).pipe(
        Effect.provide(names),
        counting.provide,
      );
      assert.deepStrictEqual(
        found,
        lookups.map(() => Option.some("onchain")),
      );
      assert.deepStrictEqual(
        counting.requests.map(({ method }) => method),
        ["eth_call"],
      );
    }),
  );

  it.effect.skipIf(!batches)(
    "an offchain name read next to others is followed: its lookup is the failure of its call alone",
    () =>
      Effect.gen(function* () {
        const answer = yield* Abi.encode(Abi.string, "offchain");
        const http = FakeHttp.make(() => FakeHttp.json({ data: answer }));
        const reader = merging();
        const namesOver = (resolver: Address.Address) =>
          Ens.layer({ resolver }).pipe(Layer.provide(http.layer), Layer.provide(reader));
        // two resolvers on one node: one keeps its records, the other asks a gateway for them
        const onchain = namesOver(yield* resolverWith(0));
        const offchain = namesOver(yield* resolverWith(1));
        const counting = Counting.make();
        const lookups = [
          ...Array.from({ length: 9 }, (_, index) =>
            Effect.provide(Ens.text(`name${index}.eth`, "url"), onchain),
          ),
          Effect.provide(Ens.text("elsewhere.eth", "url"), offchain),
        ];
        const found = yield* Effect.all(lookups, { concurrency: "unbounded" }).pipe(
          counting.provide,
        );
        assert.deepStrictEqual(found, [
          ...Array.from({ length: 9 }, () => Option.some("onchain")),
          Option.some("offchain"),
        ]);
        // the ten reads as one, then the call back of the one name that asked a gateway
        assert.deepStrictEqual(
          counting.requests.map(({ method }) => method),
          ["eth_call", "eth_call"],
        );
        assert.strictEqual(http.requests.length, 1);
      }),
  );
});
