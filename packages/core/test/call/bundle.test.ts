import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: call", bundling, () => {
  it("a program ships Effect's Cache when it reads, and the store when it gives one", async () => {
    // Effect bundled too: the cache is found by its own TypeId, whichever module of Effect brings it
    const cache = `"~effect/Cache"`;
    const definitions = await bundled(
      `import { Effect } from "effect";
       import { Erc20, Fn } from ${entry("index")};
       console.log(
         Erc20("0x0000000000000000000000000000000000000001").decimals(),
         Effect.runSync(Fn.decodeOutput(Erc20.decimals, "0x06")),
       );`,
      { external: false },
    );
    assert.notInclude(definitions, cache);
    const reads = (layer: string) =>
      bundled(
        `import { Effect, Layer } from "effect";
         import { Call, Erc20, Transport } from ${entry("index")};
         import { mainnet } from ${entry("chains")};
         const token = Erc20("0x0000000000000000000000000000000000000001");
         Effect.runFork(
           Call.all([token.decimals(), token.symbol()]).pipe(Effect.provide(${layer})),
         );`,
        { external: false },
      );
    const plain = await reads("Transport.layer(mainnet.pipe(Transport.http()))");
    assert.include(plain, cache);
    // how the value of a store is read
    const store = "(0x.*)$";
    // the store's code, and the reading of a key by `Call.cacheOf`, come with what names them
    assert.notInclude(plain, store);
    assert.notInclude(plain, "unasked ??=");
    const stored = await reads(
      "Layer.merge(Transport.layer(mainnet.pipe(Transport.http())), Call.caching({ store: Effect.succeed({ get: () => Effect.succeed(undefined), set: () => Effect.void }) }))",
    );
    assert.include(stored, store);
  });

  it("a program ships the taking with Call.hydrate, the walk and the encoding back with Call.dehydrate or Call.recorded, and only then", async () => {
    // what each is made of: the read path calls what Call.hydrate puts on the registry, and
    // notes what Call.recorded gives it, knowing neither
    const taking = /\btaking = /;
    const walk = /\bencodedBack = /;
    const dehydrate = /\bdehydrate = /;
    const recorded = /\brecorded = /;
    const program = (imports: string, before: string, after: string) =>
      bundled(
        `import { Effect } from "effect";
         import { ${imports} } from ${entry("index")};
         import { mainnet } from ${entry("chains")};
         const token = Erc20("0x0000000000000000000000000000000000000001");
         const read = Call.all([token.decimals(), Fn.optional(Erc20.name)().at("0x0000000000000000000000000000000000000001")]);
         Effect.runFork(
           Effect.andThen(${before}, ${after}).pipe(Effect.provide(Transport.layer(mainnet.pipe(Transport.http())))),
         );`,
      );
    const none = await program("Call, Erc20, Fn, Transport", "Effect.void", "read");
    for (const made of [taking, walk, dehydrate, recorded]) assert.notMatch(none, made);
    // a browser that only hydrates: no walk, no encoding back, Fn.optional and all
    const hydrates = await program("Call, Erc20, Fn, Transport", "Call.hydrate({})", "read");
    assert.match(hydrates, taking);
    for (const made of [walk, dehydrate, recorded]) assert.notMatch(hydrates, made);
    const dehydrates = await program("Call, Erc20, Fn, Transport", "read", "Call.dehydrate");
    assert.match(dehydrates, walk);
    assert.match(dehydrates, dehydrate);
    for (const made of [taking, recorded]) assert.notMatch(dehydrates, made);
    const records = await program(
      "Call, Erc20, Fn, Transport",
      "Effect.void",
      "Call.recorded(read)",
    );
    assert.match(records, walk);
    assert.match(records, recorded);
    for (const made of [taking, dehydrate]) assert.notMatch(records, made);
  });

  it("a program ships the suffix of an app when it names `Call.suffix` or `Call.attribution`, and only then", async () => {
    const program = (use: string) =>
      bundled(
        `import { Call, Tx } from ${entry("index")};
        console.log(Tx.send({ to: "0x", value: 1n }), ${use});`,
      );
    const [none, both] = await Promise.all([
      program("0"),
      program('Call.suffix("0x"), Call.attribution(["my-app"])'),
    ]);
    const marker = "80218021802180218021802180218021";
    assert.notInclude(none, marker);
    assert.include(both, marker);
    assert.isBelow(both.length - none.length, 2_500);
  });

  it("a program on the reader that does not batch ships no multicall", async () => {
    const program = (layer: string) =>
      bundled(
        `import { Effect, Layer } from "effect";
         import { Call, Erc20, Transport } from ${entry("index")};
         import { mainnet } from ${entry("chains")};
         const token = Erc20("0x0000000000000000000000000000000000000001");
         Effect.runFork(
           Call.all([token.decimals(), token.symbol()]).pipe(Effect.provide(${layer})),
         );`,
      );
    const direct = await program(
      "Layer.merge(Transport.bare(mainnet.pipe(Transport.http())), Call.direct)",
    );
    assert.include(direct, "eth_call");
    assert.notInclude(direct, `"aggregate3"`);
    // on the transport's layer, the reader that batches comes with it
    assert.include(
      await program("Transport.layer(mainnet.pipe(Transport.http()))"),
      `"aggregate3"`,
    );
  });

  it("a program ships what reads the state of the chain when it reads some, and only then", async () => {
    const program = (reads: string, layer: string) =>
      bundled(
        `import { Effect, Layer } from "effect";
         import { Call, Erc20, Transport } from ${entry("index")};
         import { mainnet } from ${entry("chains")};
         const token = Erc20("0x0000000000000000000000000000000000000001");
         Effect.runFork(Call.all([${reads}]).pipe(Effect.provide(${layer})));`,
      );
    // the contract that holds the hashes of the last blocks
    const history = "0x0000f90827f1c53a10cb7a02335b175320002935";
    const batching = "Transport.layer(mainnet.pipe(Transport.http()))";
    assert.notInclude(await program("token.decimals()", batching), history);
    assert.include(await program("token.decimals(), Call.blockNumber", batching), history);
    // alone, it brings no multicall
    const direct = "Layer.merge(Transport.bare(mainnet.pipe(Transport.http())), Call.direct)";
    const alone = await program("Call.blockNumber", direct);
    assert.include(alone, "eth_blockNumber");
    assert.notInclude(alone, `"aggregate3"`);
  });
});
