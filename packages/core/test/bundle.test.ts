import { assert, describe, it } from "@effect/vitest";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "vite-plus";
import { effectByModule, pureDefinitions } from "../vite.config.ts";
import * as logos from "../src/internal/logos.ts";

/** An entry point of the package, as a program imports it. */
const entry = (name: string) =>
  JSON.stringify(fileURLToPath(new URL(`../src/${name}.ts`, import.meta.url)));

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

/** Where a module of a test is served from: a path in `src`, which the build marks as it marks the package. */
const served = (name: string) => `/virtual/src/${name}.ts`;

type Transform = (this: any, code: string, id: string) => unknown;

/** The plugin, with what it made of each module: a hundred programs here are of the same sources. */
const remembering = <P extends { readonly transform: Transform }>(plugin: P): P => {
  const made = new Map<string, { readonly code: string; readonly output: unknown }>();
  return {
    ...plugin,
    transform(this: unknown, code: string, id: string) {
      const before = made.get(id);
      if (before?.code === code) return before.output;
      const output = plugin.transform.call(this, code, id);
      made.set(id, { code, output });
      return output;
    },
  };
};
const plugins = [remembering(effectByModule), remembering(pureDefinitions)];

/**
 * What a bundler keeps of a program: the sources go through the marks the build puts on what
 * a module defines as it loads, so this is what an application gets of the built package.
 * `modules` are more modules of the package, by name, written for a test. `dev` is the flag Vite
 * sets for a page in development.
 */
const bundled = async (
  program: string,
  {
    modules = {},
    external = true,
    dev = false,
  }: { modules?: Record<string, string>; external?: boolean; dev?: boolean } = {},
): Promise<string> => {
  const sources = new Map(Object.entries(modules).map(([name, code]) => [served(name), code]));
  const result = await build({
    configFile: false,
    logLevel: "silent",
    define: { "import.meta.env.DEV": JSON.stringify(dev) },
    plugins: [
      ...plugins,
      {
        name: "program",
        resolveId: (id) => (id === "program" ? "\0program" : id in modules ? served(id) : null),
        load: (id) => (id === "\0program" ? program : (sources.get(id) ?? null)),
      },
    ],
    build: {
      write: false,
      minify: false,
      modulePreload: false,
      rollupOptions: {
        input: "program",
        // Effect and the hashes are not bundled, and are taken for what their packages say
        // they are: without effects of their own when a program imports them.
        external: external ? [/^effect/, /^@noble/] : [],
        treeshake: { moduleSideEffects: "no-external" },
      },
    },
  });
  return [result]
    .flat()
    .flatMap((built) => ("output" in built ? built.output : []))
    .map((chunk) => ("code" in chunk ? chunk.code : ""))
    .join("");
};

// A bundler runs in each test: it is given time, since the whole suite runs beside it.
describe("bundle", { timeout: 60_000, concurrent: true }, () => {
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

  it("a program that sends ships the Schemas of its failures when it names one, and only then", async () => {
    const sending = (more: string) =>
      bundled(`import { Effect } from "effect"; import { Tx } from ${entry("index")};
        console.log(Tx.send({}), ${more});`);
    // what a failure nobody can say for sure is written with
    const schemas = 'inconclusive", "unanswered';
    assert.notInclude(await sending("0"), schemas);
    assert.include(await sending("Tx.Reverted.schema([])"), schemas);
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

  it("a program ships the standard contracts it imports, and no other", async () => {
    // a function that only one of them declares, as its definition names it. ERC-6909 has each of
    // ERC-20: there it is how the symbol of MKR is read
    const only = {
      Erc20: "No text in 32 bytes",
      Erc721: `"tokenOfOwnerByIndex"`,
      Erc1155: `"safeBatchTransferFrom"`,
      Erc6909: `"setOperator"`,
      Erc4626: `"previewRedeem"`,
    };
    const using = (name: string) =>
      bundled(`import { ${name} } from ${entry("index")}; console.log(${name});`);
    const holds = (code: string) =>
      Object.entries(only).flatMap(([name, definition]) =>
        code.includes(definition) ? [name] : [],
      );
    // a contract made by hand, and one parsed: none of the five
    const none = await bundled(
      `import { Abi, Contract, Fn } from ${entry("index")};
       const balanceOf = Fn.view("balanceOf", { inputs: [Abi.address], outputs: Abi.uint256 });
       console.log(Contract.extend(Contract.make({ balanceOf }), Abi.parse(["error Paused()"])));`,
    );
    assert.deepStrictEqual(holds(none), []);
    // a standard's module is of definitions: a program that imports one of them ships it, not
    // its siblings
    const one = await bundled(
      `import { transfer } from ${entry("standards/Erc20")}; console.log(transfer("0x", 1n).at("0x"));`,
    );
    assert.include(one, `"transfer"`);
    assert.deepStrictEqual(holds(one), []);
    // the contract is one value: a program that names it ships its functions, whichever it calls
    const named = await bundled(
      `import { Erc20 } from ${entry("index")}; console.log(Erc20("0x").transfer("0x", 1n));`,
    );
    assert.include(named, `"transfer"`);
    assert.deepStrictEqual(holds(named), ["Erc20"]);
    assert.deepStrictEqual(holds(await using("Erc20")), ["Erc20"]);
    assert.deepStrictEqual(holds(await using("Erc721")), ["Erc721"]);
    assert.deepStrictEqual(holds(await using("Erc1155")), ["Erc1155"]);
    assert.deepStrictEqual(holds(await using("Erc6909")), ["Erc6909"]);
    // a vault is its share token: ERC-4626 holds the functions of ERC-20
    assert.deepStrictEqual(holds(await using("Erc4626")), ["Erc20", "Erc4626"]);
    assert.deepStrictEqual(holds(await using("TypedData")), []);
    // the check of ERC-165 is no contract: it ships none, and nobody else ships it
    const asking = "6040608a606039";
    const check = await using("Erc165");
    assert.include(check, asking);
    assert.deepStrictEqual(holds(check), []);
    assert.notInclude(await using("Erc721"), asking);
  });

  it("a program ships the Schema of an amount when it names it, and only then", async () => {
    const using = (use: string) =>
      bundled(`import { Amount } from ${entry("index")}; console.log(${use});`);
    const parsing = await using(`Amount.parse("1.5", 6), Amount.format(1n, 6, { digits: 2 })`);
    assert.include(parsing, "TooManyDecimals");
    assert.notInclude(parsing, "effect/Schema");
    assert.include(await using("Amount.schema(6)"), "effect/Schema");
  });

  it("a program that reads a signature ships no curve", async () => {
    const curve = "@noble/curves";
    const reading = await bundled(
      `import { Signature } from ${entry("index")}; console.log(Signature.fromHex, Signature.toHex);`,
    );
    assert.notInclude(reading, curve);
    // what recovers a signer does
    const recovering = await bundled(
      `import { Signature } from ${entry("index")}; console.log(Signature.recover);`,
    );
    assert.include(recovering, curve);
  });

  it("a program ships the reader of signatures when it parses signatures, and only then", async () => {
    // a message of the reader of signatures
    const reader = "A struct has one member or more";
    const made = `Contract.make({ pause: Fn.nonpayable("pause") })`;
    const without = [
      // the functions and the events of a token and of a vault
      `import { Erc20, Erc4626 } from ${entry("index")};
       console.log(Erc20.transfer, Erc4626.deposit, Erc20.Transfer, Erc4626.Deposit);`,
      // a built-in contract extended with one made by hand
      `import { Contract, Erc20, Fn } from ${entry("index")};
       console.log(Contract.extend(Erc20, ${made}));`,
      // a contract extended with a built-in one: its module is passed whole
      `import { Contract, Erc721, Fn } from ${entry("index")};
       console.log(Contract.extend(${made}, Erc721));`,
      // a built-in contract extended with another
      `import { Contract, Erc1155, Erc4626 } from ${entry("index")};
       console.log(Contract.extend(Erc4626, Erc1155));`,
    ];
    for (const program of without) assert.notInclude(await bundled(program), reader);
    // signatures are parsed in the open: the program that writes some names `Abi.parse`
    const parsing = await bundled(
      `import { Abi, Contract, Erc20 } from ${entry("index")};
       console.log(Contract.extend(Erc20, Abi.parse(["error Paused()"])));`,
    );
    assert.include(parsing, reader);
  });

  it("a program ships the code that validates signatures when it verifies one, and only then", async () => {
    const { creation } = await import("../src/internal/bytecode/ValidateSigOffchain.ts");
    const validator = creation.slice(0, 200);
    const verifies = await bundled(
      `import { Signature } from ${entry("index")}; console.log(Signature.verifyMessage);`,
    );
    assert.include(verifies, validator);
    // an app in a Safe asks the Safe itself what it signed
    const inside = await bundled(
      `import { SafeApp } from ${entry("safe")}; console.log(SafeApp.wallets);`,
    );
    assert.include(inside, `"0x1626ba7e"`); // isValidSignature
    assert.notInclude(inside, validator);
  });

  it("a program ships the factory of deployments when it names it, and only then", async () => {
    const from = entry("index");
    const at = `"0x${"70".repeat(20)}"`;
    const FACTORY = "0x4e59b44847b379578588920ca78fbf26c0b4956c";
    const sending = await bundled(
      `import { Erc20, Tx } from ${from}; console.log(Erc20(${at}).transfer(${at}, 1n).pipe(Tx.send));`,
    );
    const deploying = await bundled(
      `import { Deploy, Tx } from ${from}; console.log(Deploy.fromJson([], "0x6001")().pipe(Tx.send), Deploy.deployed);`,
    );
    const placing = await bundled(
      `import { Deploy, Tx } from ${from}; console.log(Deploy.fromJson([], "0x6001")().pipe(Deploy.deterministic("0x"), Tx.send));`,
    );
    for (const code of [sending, deploying]) {
      assert.notInclude(code, FACTORY);
      assert.notInclude(code, `"AlreadyDeployed"`);
    }
    // what reads a bytecode is of deployments, and a JSON ABI brings no reader of signatures
    assert.notInclude(sending, "The bytecode");
    assert.include(deploying, "The bytecode");
    assert.notInclude(deploying, "Only payable follows");
    assert.include(placing, FACTORY);
    assert.include(placing, `"AlreadyDeployed"`);
    assert.notInclude(placing, "it was not deployed on this chain");
  });

  it("a program ships what asks Safe's service when it names that queue, and only then", async () => {
    const service = "multisig-transactions";
    const signing = `import { Safe, SafeQueue } from ${entry("safe")};
      console.log(Safe.signer`;
    assert.include(await bundled(`${signing}, SafeQueue.hosted);`), service);
    const inMemory = await bundled(`${signing}, SafeQueue.memory);`);
    for (const other of [service, "The store of the queue"]) assert.notInclude(inMemory, other);
    // an app in a Safe leaves all of that to the page around
    const inside = await bundled(
      `import { SafeApp } from ${entry("safe")}; console.log(SafeApp.wallets);`,
    );
    for (const part of [service, "execTransaction", "createProxyWithNonce"]) {
      assert.notInclude(inside, part);
    }
  });

  it("an app ships the picture of a wallet that it lists, with its licence, and no other", async () => {
    const holds = (code: string) =>
      Object.entries(logos).flatMap(([name, picture]) => (code.includes(picture) ? [name] : []));
    const using = (from: string, use: string) =>
      bundled(`import { ${use.split(".")[0]} } from ${entry(from)}; console.log(${use});`);
    const coinbase = await using("coinbase", "CoinbaseWallet.wallets");
    const safe = await using("safe", "SafeApp.wallets");
    assert.deepStrictEqual([holds(coinbase), holds(safe)], [["coinbase"], ["safe"]]);
    for (const code of [coinbase, safe]) assert.include(code, "Copyright (c) 2024 Rainbow");
    // the extensions of a browser, and the wallet with no list
    for (const without of [
      await using("index", "Connection.page({ wallets: Wallets.browser }), Wallets"),
      await using("coinbase", "CoinbaseWallet.layer, CoinbaseWallet.provider"),
      await using("safe", "SafeApp.layer, SafeApp.status"),
    ]) {
      assert.deepStrictEqual(holds(without), []);
      assert.notInclude(without, "Rainbow, https");
      assert.notInclude(without, "(c) 2024 Rainbow");
    }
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

  it("a program ships the chains it names, and no other", async () => {
    const code = await bundled(`import { base } from ${entry("chains")}; console.log(base);`);
    assert.include(code, "https://mainnet.base.org");
    // nothing of Ethereum, of OP Mainnet or of a local node
    assert.notInclude(code, "etherscan");
    assert.notInclude(code, "optimism");
    assert.notInclude(code, "127.0.0.1");
    // a chain is data: it brings no transport
    assert.notInclude(code, "eth_chainId");
    assert.isBelow(code.length, 1850);
  });

  it("a program ships seed phrases when it imports them, the word lists it names, and no other", async () => {
    // what each is made of: the key every tree of BIP-32 starts with, and the first words of a list
    const marks = {
      derivation: `"Bitcoin seed"`,
      english: "abandon ability able",
      french: "abaisser abandon",
    };
    const holds = (code: string) =>
      Object.entries(marks).flatMap(([name, mark]) => (code.includes(mark) ? [name] : []));
    // a new private key is no phrase: it comes with the signers
    const keys = await bundled(
      `import { Signer } from ${entry("index")};
       console.log(Signer.privateKey, Signer.generatePrivateKey);`,
    );
    assert.deepStrictEqual(holds(keys), []);
    const lists = `import { english } from ${entry("mnemonic/wordlists/english")};
       import { french } from ${entry("mnemonic/wordlists/french")};`;
    const sending = await bundled(
      `import { Mnemonic } from ${entry("mnemonic")};
       ${lists}
       console.log(Mnemonic.make, Mnemonic.signer, english);`,
    );
    assert.deepStrictEqual(holds(sending), ["derivation", "english"]);
    assert.include(sending, "eth_sendRawTransaction");
    // a program that derives a key and signs with it ships nothing that sends
    const signing = await bundled(
      `import { Mnemonic } from ${entry("mnemonic")};
       import { SignOnly } from ${entry("index")};
       ${lists}
       console.log(Mnemonic.make, Mnemonic.toSeed, Mnemonic.privateKey, SignOnly.privateKey, french);`,
    );
    assert.deepStrictEqual(holds(signing), ["derivation", "french"]);
    assert.notInclude(signing, "eth_sendRawTransaction");
    // and a new phrase is written without deriving anything
    const fresh = await bundled(
      `import { Mnemonic } from ${entry("mnemonic")};
       ${lists}
       console.log(Mnemonic.generate(english));`,
    );
    assert.deepStrictEqual(holds(fresh), ["english"]);
  });

  it("a program that opens no keystore ships neither its format nor its scrypt", async () => {
    // what each is made of: the cipher a file names, and the module the slow step comes from
    const marks = ["aes-128-ctr", "@noble/hashes/scrypt.js"];
    const signing = await bundled(
      `import { Signer, SignOnly } from ${entry("index")};
       console.log(Signer.privateKey, SignOnly.privateKey);`,
    );
    for (const mark of marks) assert.notInclude(signing, mark);
    const opening = await bundled(
      `import { Keystore } from ${entry("index")}; console.log(Keystore.decrypt);`,
    );
    for (const mark of marks) assert.include(opening, mark);
    // and one that opens a file ships nothing that sends
    assert.notInclude(opening, "eth_sendRawTransaction");
  });

  it("a program that asks who signed ships no validator, and none of the reads", async () => {
    // the bytes ERC-6492 ends a wrapped signature with, which the validator's code holds
    const validator = "6492649264926492";
    const recovering = await bundled(
      `import { Signature } from ${entry("index")}; console.log(Signature.recoverMessage);`,
    );
    assert.notInclude(recovering, validator);
    assert.notInclude(recovering, "eth_call");
    const verifying = await bundled(
      `import { Signature } from ${entry("index")}; console.log(Signature.verifyMessage);`,
    );
    assert.include(verifying, validator);
    assert.include(verifying, "eth_call");
  });

  it("a program ships the side of a sign-in it is on, and nothing of the other", async () => {
    // a message of each part, and the bytes ERC-6492 ends a wrapped signature with
    const [validator, nonces, prompt, recap] = [
      "6492649264926492",
      "The nonce was used already",
      "wallet_connect",
      "I further authorize the stated URI",
    ];
    const using = (names: string) =>
      bundled(`import { Siwe } from ${entry("siwe")}; console.log(${names});`);
    const browser = await using("Siwe.signIn");
    assert.include(browser, "wants you to sign in");
    for (const other of [validator, nonces, prompt, recap, "eth_call"]) {
      assert.notInclude(browser, other);
    }
    // nor, with the wallet that signs, what a node says of a transaction
    const page = await bundled(
      `import { Effect } from "effect";
       import { SignOnly } from ${entry("index")};
       import { Siwe } from ${entry("siwe")};
       globalThis.signIn = (wallet, fields) =>
         Siwe.signIn(fields).pipe(Effect.provide(SignOnly.wallet(wallet)));`,
    );
    assert.include(page, "personal_sign");
    for (const other of ["nonce too low", "blockTimestamp"]) assert.notInclude(page, other);
    // nor, when it connects by signing in, what a signer can do beyond that
    const connecting = await using("Siwe.connect");
    for (const its of [prompt, "personal_sign"]) assert.include(connecting, its);
    for (const other of ["eth_signTypedData_v4", "eth_sendTransaction"]) {
      assert.notInclude(connecting, other);
    }
    const server = await using("Siwe.nonce, Siwe.Nonces.memory, Siwe.verify");
    assert.include(server, validator);
    assert.include(server, nonces);
    for (const other of [prompt, recap, "siwe-nonce:"]) {
      assert.notInclude(server, other);
    }
    // giving a nonce is no more than that
    const giving = await using("Siwe.nonce, Siwe.Nonces.memory");
    assert.notInclude(giving, "wants you to sign in");
  });

  it("a page that signs in ships nothing that sends, and a key ships no page", async () => {
    const using = (name: string) =>
      bundled(`import { SignOnly } from ${entry("index")}; console.log(${name});`);
    const page = await using("SignOnly.page");
    assert.include(page, "wallet_switchEthereumChain");
    assert.notInclude(page, "eth_sendTransaction");
    assert.notInclude(await using("SignOnly.privateKey"), "eth_accounts");
  });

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

  it("a program ships what delegates when it names it, and only then", async () => {
    // the start of the batch of ERC-7821, the address of a delegate, a message of the batching,
    // one of the check
    const marks = {
      erc7821: "${word(64)}",
      delegate: "0xe6cae83bde06e4c305530e199d7217f42808555b",
      batching: "it runs no batch through",
      check: "DelegationSkipped",
    };
    const holds = async (program: string) => {
      const code = await bundled(
        `import { Delegation, Signer, Tx } from ${entry("index")}; ${program}`,
      );
      return Object.entries(marks).flatMap(([name, mark]) => (code.includes(mark) ? [name] : []));
    };
    // a signer with a key that sends: it can authorize, and ships none of the module
    const sending = `console.log(Tx.send, Signer.privateKey, Signer.signAuthorization, Tx.delegate);`;
    assert.deepStrictEqual(await holds(sending), []);
    assert.deepStrictEqual(await holds(`console.log(Delegation.get, Delegation.revoke);`), []);
    assert.deepStrictEqual(await holds(`console.log(Delegation.check);`), ["check"]);
    assert.deepStrictEqual(
      await holds(`console.log(Delegation.batching(Delegation.simple7702));`),
      ["delegate", "batching"],
    );
    assert.deepStrictEqual(await holds(`console.log(Delegation.erc7821("0x"));`), ["erc7821"]);
  });

  it("a program ships the smart account it names, and no other", async () => {
    // the factory of one, the contract of another, what a passkey is asked with, a paymaster
    // service, and a name that only `EntryPoint.Contract` declares
    const marks = {
      coinbase: "0xba5ed110efdba3d005bfc882d75358acbbb85842",
      simple7702: "0xa46cc63ebf4bd77888aa327837d20b23a63a56b5",
      passkey: "navigator.credentials",
      paymaster: "pm_getPaymasterStubData",
      contract: `"AccountDeployed"`,
    };
    const holds = async (program: string) => {
      const code = await bundled(
        `import { Tx } from ${entry("index")};
         import { Bundler, EntryPoint, Passkey, Paymaster, SmartAccount } from ${entry("erc4337")};
         console.log(Tx.send, Bundler.layer, ${program});`,
      );
      return Object.entries(marks).flatMap(([name, mark]) => (code.includes(mark) ? [name] : []));
    };
    assert.deepStrictEqual(await holds(`SmartAccount.signer(SmartAccount.coinbase())`), [
      "coinbase",
    ]);
    assert.deepStrictEqual(await holds(`SmartAccount.signer(SmartAccount.simple7702())`), [
      "simple7702",
    ]);
    assert.deepStrictEqual(
      await holds(`SmartAccount.sponsored(SmartAccount.coinbase()), Paymaster.layer`),
      ["coinbase", "paymaster"],
    );
    assert.deepStrictEqual(
      await holds(`SmartAccount.signer(SmartAccount.coinbasePasskey(saved)), Passkey.browser`),
      ["coinbase", "passkey"],
    );
    assert.deepStrictEqual(await holds(`EntryPoint.Contract`), ["contract"]);
    // and a program that sends with a key ships nothing of smart accounts
    const key = await bundled(
      `import { Signer, Tx } from ${entry("index")}; console.log(Tx.send, Signer.privateKey);`,
    );
    assert.notInclude(key, "eth_estimateUserOperationGas");
    assert.notInclude(key, "eth_getUserOperationReceipt");
    // but for the entry points: a wait may be for the wallet of a contract account, and reads them
    assert.include(key, "0x4337084d9e255ff0702461cf8895ce9e3b5ff108");
  });

  it("an estimate refuses what a signer refuses, and ships no encoder for it", async () => {
    const page = await bundled(
      `import { Signer, Tx } from ${entry("index")}; console.log(Tx.send, Tx.estimate, Signer.wallet);`,
    );
    // which fields go together, and not whether a number fits its field, which the encoder says
    assert.include(page, "is not a field of a transaction of type");
    assert.notInclude(page, "is not an unsigned integer its field can hold");
  });

  it("a program ships what blobs take when it names `Blob`, and only then", async () => {
    // a message of the sidecar, one of the bytes a node takes, one of the reading back
    const marks = {
      sidecar: "cell proofs for each",
      network: "no blobs are beside it",
      beacon: "beacon/genesis",
      kzg: "The KZG library failed",
      data: "does not say where the data ends",
    };
    const holds = async (program: string) => {
      const code = await bundled(`import { Blob, Signer, Tx } from ${entry("index")}; ${program}`);
      // whichever part it is, no trusted setup comes with it: every one names its points so
      assert.notInclude(code, "g1_lagrange");
      return Object.entries(marks).flatMap(([name, mark]) => (code.includes(mark) ? [name] : []));
    };
    // a signer with a key can send blobs: the sidecar it is given brings the code
    assert.deepStrictEqual(await holds(`console.log(Tx.send, Signer.privateKey);`), []);
    assert.deepStrictEqual(await holds(`console.log(Blob.fromBytes, Blob.gasPerBlob);`), []);
    assert.deepStrictEqual(await holds(`console.log(Blob.toBytes);`), ["data"]);
    assert.deepStrictEqual(await holds(`console.log(Blob.sidecar, Blob.kzg);`), ["sidecar", "kzg"]);
    assert.deepStrictEqual(await holds(`console.log(Blob.beacon);`), ["beacon"]);
    assert.deepStrictEqual(await holds(`console.log(Blob.detach);`), ["sidecar", "network"]);
  });

  it("a program ships Abi.oneOf when it names it or Erc20, and only then", async () => {
    // what it is made of: its refusals and its trying
    const oneOf = /Put the dynamic types first/;
    const program = (imports: string, made: string) =>
      bundled(
        `import { Effect } from "effect";
         import { ${imports} } from ${entry("index")};
         import { mainnet } from ${entry("chains")};
         const asset = Fn.view("asset", { outputs: Abi.address });
         Effect.runFork(
           Call.all([asset().at("0x0000000000000000000000000000000000000002"), ${made}]).pipe(
             Effect.provide(Transport.layer(mainnet.pipe(Transport.http()))),
           ),
         );`,
      );
    const neither = await program("Abi, Call, Fn, Transport", "Call.blockNumber");
    assert.notMatch(neither, oneOf);
    const named = await program(
      "Abi, Call, Fn, Transport",
      `Fn.view("symbol", { outputs: Abi.oneOf([Abi.string, Abi.bytes32]) })().at("0x0000000000000000000000000000000000000001")`,
    );
    assert.match(named, oneOf);
    const erc20 = await program(
      "Abi, Call, Erc20, Fn, Transport",
      `Erc20("0x0000000000000000000000000000000000000001").symbol()`,
    );
    assert.match(erc20, oneOf);
  });

  it("a program ships Fn.optional and Fn.firstOf when it names them, and only then", async () => {
    // what each is made of: the read path calls what a definition holds, and ships neither
    const optional = /\bisEmpty = /;
    const firstOf = /\bremembered = /;
    const program = (made: string) =>
      bundled(
        `import { Effect } from "effect";
         import { Abi, Call, Erc20, Fn, Transport } from ${entry("index")};
         import { mainnet } from ${entry("chains")};
         const token = Erc20("0x0000000000000000000000000000000000000001");
         const asset = Fn.view("asset", { outputs: Abi.address });
         const token2 = Fn.view("token", { outputs: Abi.address });
         Effect.runFork(
           Call.all([token.decimals(), ${made}]).pipe(Effect.provide(Transport.layer(mainnet.pipe(Transport.http())))),
         );`,
      );
    const neither = await program(`asset().at("0x0000000000000000000000000000000000000002")`);
    assert.notMatch(neither, optional);
    assert.notMatch(neither, firstOf);
    const optionalOnly = await program(
      `Fn.optional(Erc20.symbol)().at("0x0000000000000000000000000000000000000002")`,
    );
    assert.match(optionalOnly, optional);
    assert.notMatch(optionalOnly, firstOf);
    const firstOfOnly = await program(
      `Fn.firstOf([asset, token2])().at("0x0000000000000000000000000000000000000002")`,
    );
    assert.match(firstOfOnly, firstOf);
    assert.notMatch(firstOfOnly, optional);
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

  it("a program that encodes and decodes ships none of the reads", async () => {
    // a function gives data, and the data is encoded in the open: nothing of a node, of the
    // reader or of Multicall3 comes with it
    const abi = await bundled(
      `import { Effect } from "effect";
       import { Erc20, Fn } from ${entry("index")};
       console.log(
         Effect.runSync(Fn.encodeCall(Erc20.transfer("0x0000000000000000000000000000000000000001", 1n))),
         Effect.runSync(Fn.decodeOutput(Erc20.balanceOf, "0x01")),
       );`,
    );
    assert.include(abi, `"transfer"`);
    assert.notInclude(abi, "eth_call");
    assert.notInclude(abi, "aggregate3");
    // no service of ours is made: not the transport's, nor the reader's, which a read of a
    // definition looks up by its key alone
    assert.notInclude(abi, `"@ethect/core/Transport"`);
    assert.notInclude(abi, "eth_chainId");
    assert.notInclude(abi, "Context.Service(");
    // nor does a read that is made and not run: the definition imports nothing that reads
    const made = await bundled(
      `import { Erc20 } from ${entry("index")};
       console.log(Erc20("0x0000000000000000000000000000000000000001").decimals());`,
    );
    assert.notInclude(made, "eth_call");
    assert.notInclude(made, "aggregate3");
    // nor Effect's cache, which only a read brings: a definition says its rule as data
    assert.notInclude(abi, "effect/Cache");
    assert.notInclude(made, "effect/Cache");
    // a program that reads ships them, with the layer that gives its reader
    const read = await bundled(
      `import { Effect } from "effect";
       import { Erc20, Transport } from ${entry("index")};
       import { mainnet } from ${entry("chains")};
       Effect.runFork(
         Erc20("0x0000000000000000000000000000000000000001")
           .decimals()
           .pipe(Effect.provide(Transport.layer(mainnet.pipe(Transport.http())))),
       );`,
    );
    assert.include(read, "eth_call");
    assert.include(read, `"aggregate3"`);
    assert.include(read, "effect/Cache");
    assert.include(read, `"@ethect/core/Transport"`);
    assert.include(read, "Context.Service(");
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

  it("a page that loads the test wallet in development has none of it in production", async () => {
    // `main.tsx` and `test-wallets.ts` of the guide `guides/browser-wallet`, without React
    const page = `if (import.meta.env.DEV) void import("testWallets"); console.log("the page");`;
    const modules = {
      testWallets: `import { Effect } from "effect";
        import { TestSigner, TestWallet } from ${entry("testing")};
        import { Transport } from ${entry("index")};
        import { anvil } from ${entry("chains")};
        globalThis.wallet = Effect.gen(function* () {
          const wallet = yield* TestWallet.make({ accounts: TestSigner.accounts });
          yield* TestWallet.announce(wallet, { name: "Local wallet" });
          return yield* Effect.never;
        }).pipe(Effect.scoped, Effect.provide(Transport.layer(anvil.pipe(Transport.http()))), Effect.runFork);`,
    };
    assert.include(await bundled(page, { modules, dev: true }), "eip6963:announceProvider");
    const production = await bundled(page, { modules });
    assert.strictEqual(production.replace(/^\/\/.*\n/gm, "").trim(), `console.log("the page");`);
  });
});
