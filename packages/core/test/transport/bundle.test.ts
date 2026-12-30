import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: transport", bundling, () => {
  it("a program ships Effect's HTTP when it names a node over HTTP, and only then", async () => {
    const over = async (transport: string) => {
      const code = await bundled(`import { Transport } from ${entry("index")};
        import { mainnet } from ${entry("chains")};
        console.log(Transport.layer(mainnet.pipe(${transport})));`);
      return [...code.matchAll(/from "effect\/http\/(\w+)"/g)].map(([, name]) => name);
    };
    assert.deepStrictEqual(await over("Transport.eip1193(globalThis.ethereum)"), []);
    assert.deepStrictEqual(await over(`Transport.webSocket("wss://node.example")`), []);
    // and of it what asks: nothing of its servers, and nothing that reads a body as a Schema says
    const asks = [
      "FetchHttpClient",
      "HttpClient",
      "HttpClientRequest",
      "HttpTraceContext",
      // which headers are a secret: a request of Effect's has it already
      "Headers",
      // the body of an answer, and why it cannot be read: `fetch` as a client has both already
      "HttpClientError",
      "HttpClientResponse",
    ];
    assert.sameMembers(await over(`Transport.http("https://node.example")`), asks);
    assert.sameMembers(await over("Transport.http()"), asks);
  });

  it("the name and the password of a URL take no encoder of Effect's", async () => {
    const code = await bundled(`import { Transport } from ${entry("index")};
      import { mainnet } from ${entry("chains")};
      console.log(Transport.layer(mainnet.pipe(Transport.http("https://node.example"))));`);
    assert.include(code, "authorization");
    assert.notMatch(code, /from "effect\/encoding\/Base64"/);
  });

  it("a page on a wallet ships no PubSub", async () => {
    const code = await bundled(`import { Eip1193 } from ${entry("index")};
      console.log(Eip1193.layer(globalThis.ethereum));`);
    assert.include(code, "eth_subscription");
    assert.notMatch(code, /from "effect\/PubSub"/);
  });

  it("a program ships the way of merging transports that it names, and no other", async () => {
    // what each one is made with, as its module writes it
    const marks = {
      fallback: `merged("fallback"`,
      weighted: `merged("weighted"`,
      routed: `merged("routed"`,
    };
    const using = (name: string) =>
      bundled(`import { Transport } from ${entry("index")}; console.log(Transport.${name});`);
    const holds = (code: string) =>
      Object.entries(marks).flatMap(([name, mark]) => (code.includes(mark) ? [name] : []));
    const fallback = await using("fallback");
    assert.deepStrictEqual(holds(fallback), ["fallback"]);
    // the draw is the one of `weighted`
    assert.notInclude(fallback, "Random");
    const weighted = await using("weighted");
    assert.deepStrictEqual(holds(weighted), ["weighted"]);
    assert.include(weighted, "Random");
    assert.deepStrictEqual(holds(await using("routed")), ["routed"]);
    // one transport for one chain, or one for each chain: nothing is merged
    const one = await bundled(
      `import { Transport } from ${entry("index")};
       import { base, mainnet } from ${entry("chains")};
       console.log(
         Transport.layer(base.pipe(Transport.http())),
         Transport.chains([mainnet.pipe(Transport.http()), base.pipe(Transport.http("https://base.example"))]),
       );`,
    );
    assert.deepStrictEqual(holds(one), []);
    assert.notInclude(one, "cooldown");
  });

  it("a program ships the spans and the metrics of a transport when it names `Transport.measured`, and only then", async () => {
    // what the metrics are named with, as their module writes them
    const metrics = "ethect_transport_";
    const ofRequests = ["requests", "duration", "failures"].map((name) => `${metrics}${name}`);
    const ofSubscriptions = ["subscriptions", "pushed"].map((name) => `${metrics}${name}`);
    const holds = (code: string) =>
      [...ofRequests, ...ofSubscriptions].filter((name) => code.includes(name));
    const over = (transport: string) =>
      bundled(
        `import { Transport } from ${entry("index")};
         import { base } from ${entry("chains")};
         console.log(Transport.layer(base.pipe(${transport})));`,
      );
    const http = `Transport.http("https://base.example")`;
    const measured = await over(`${http}, Transport.measured`);
    assert.deepStrictEqual(holds(measured), ofRequests);
    assert.include(measured, "Metric.counter");
    // it is of the requests: over HTTP it ships nothing of streams
    assert.notInclude(measured, "Stream.");
    // what a transport pushes is measured by a wrap of its own, with its two counters
    const pushed = await over(`${http}, Transport.measuredSubscriptions`);
    assert.deepStrictEqual(holds(pushed), ofSubscriptions);
    assert.include(pushed, "Stream.tap");
    assert.notInclude(pushed, "Metric.timer");
    // a program that reads the metrics itself names all five
    const read = await bundled(
      `import { Transport } from ${entry("index")}; console.log(Transport.metrics);`,
    );
    assert.deepStrictEqual(holds(read), [...ofRequests, ...ofSubscriptions]);
    // and a transport alone, or several as one, ships none of it
    const alone = await bundled(
      `import { Transport } from ${entry("index")};
       import { base } from ${entry("chains")};
       console.log(Transport.layer(base.pipe(${http})), Transport.fallback);`,
    );
    assert.notInclude(alone, metrics);
    assert.notInclude(alone, "Metric");
  });

  it("a program ships the streams of a wrap when it names `Transport.wrapSubscriptions`, and only then", async () => {
    const over = (transport: string) =>
      bundled(
        `import { Transport } from ${entry("index")};
         import { base } from ${entry("chains")};
         console.log(Transport.layer(base.pipe(${transport})));`,
      );
    const http = `Transport.http("https://base.example")`;
    // what a wrap is made with, and what makes the items of a wrapped subscription
    const wrap = "started(";
    const streams = "Stream.updateContext";
    // a wrap of requests around HTTP: nothing of streams, and it measures nothing
    const requests = await over(
      `${http}, Transport.wrap({ request: (request, next) => next(request) })`,
    );
    assert.include(requests, wrap);
    assert.notInclude(requests, "Stream.");
    assert.notInclude(requests, "Metric");
    // a wrap of subscriptions ships them, whatever its transport
    const subscriptions = await over(
      `${http}, Transport.wrapSubscriptions({ subscribe: (params, next) => next(params) })`,
    );
    assert.include(subscriptions, wrap);
    assert.include(subscriptions, streams);
    assert.notInclude(subscriptions, "Metric");
    // and a transport alone ships neither
    const alone = await over(http);
    assert.notInclude(alone, wrap);
    assert.notInclude(alone, "Stream.");
  });

  it("a program on the transport alone ships no reader", async () => {
    const program = (layer: string) =>
      bundled(
        `import { Effect } from "effect";
         import { Eth } from ${entry("rpc")};
         import { Transport } from ${entry("index")};
         import { mainnet } from ${entry("chains")};
         Effect.runFork(
           Eth.getBalance("0x0000000000000000000000000000000000000001").pipe(Effect.provide(${layer})),
         );`,
      );
    assert.notInclude(
      await program("Transport.bare(mainnet.pipe(Transport.http()))"),
      `"aggregate3"`,
    );
    assert.include(
      await program("Transport.layer(mainnet.pipe(Transport.http()))"),
      `"aggregate3"`,
    );
  });
});
