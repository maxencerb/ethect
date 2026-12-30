import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { afterEach, vi } from "vite-plus/test";
import { createPublicClient, custom, encodeAbiParameters, RpcRequestError } from "viem";
import { parseAvatarRecord } from "viem/ens";
import type { Address, Call } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import * as MockFetch from "../harness/mockFetch.ts";
import * as FakeHttp from "./fakeHttp.ts";
import * as Names from "./names.ts";

const text = (value: string) => encodeAbiParameters([{ type: "string" }], [value]);

/** A name with an avatar record, and what stands behind the record when it names a token. */
interface Scenario {
  readonly record: string;
  /** What the token's contract returns for its URI. Absent: the read reverts. */
  readonly tokenUri?: string;
  /** What the server of the metadata answers. */
  readonly metadata?: { readonly body: string; readonly status?: number };
  readonly gateways?: { readonly ipfs?: string; readonly arweave?: string };
  readonly chainId?: number;
  readonly hosts?: ReadonlyArray<string>;
}

const reverted = () =>
  Names.reverting({ abi: Names.universal, errorName: "Error", args: ["no such token"] });

/** The avatar, as `Ens.avatar` gives it, with every read and request it made. */
const ours = ({ record, tokenUri, metadata, gateways, chainId, hosts }: Scenario) =>
  Effect.gen(function* () {
    const http = FakeHttp.make(() =>
      metadata === undefined
        ? Effect.die("no metadata was expected to be asked for")
        : new Response(metadata.body, { status: metadata.status ?? 200 }),
    );
    const names = Names.make({
      http,
      ...(gateways && { gateways }),
      ...(chainId !== undefined && { chainId }),
      ...(hosts && { hosts }),
      answer: (_, index) => {
        if (index === 0) return Names.resolved(text(record));
        return tokenUri === undefined ? reverted() : text(tokenUri);
      },
    });
    const avatar = yield* Effect.provide(Ens.avatar("a.eth"), names.layer);
    return { avatar: Option.getOrNull(avatar), reads: names.requests, requests: http.requests };
  });

/**
 * The same record through viem's `parseAvatarRecord`, its node and `fetch` scripted. viem asks
 * the URL it is about to give with HEAD: that request is answered as an image.
 */
const viems = async ({ record, tokenUri, metadata, gateways }: Scenario) => {
  const client = createPublicClient({
    transport: custom(
      {
        request: async (body: { method: string }) => {
          if (tokenUri !== undefined) return text(tokenUri);
          const error = { code: 3, message: "execution reverted" };
          throw new RpcRequestError({ body, error, url: "node.test" });
        },
      },
      { retryCount: 0 },
    ),
  });
  vi.stubGlobal("fetch", async (_: string, init: RequestInit = {}) =>
    init.method === "HEAD"
      ? new Response(null, { headers: { "content-type": "image/png" } })
      : new Response(metadata?.body ?? "", { status: metadata?.status ?? 200 }),
  );
  return parseAvatarRecord(client, { record, ...(gateways && { gatewayUrls: gateways }) }).catch(
    () => null,
  );
};

const CID = "QmYA6ZpEARgHvRHZQdFPynMMX8NtdL2JCadvyuyG2oA88u";
const CID_V1 = "bafkreifnrjhkl7ccr2ifwn2n7ap6dh2way25a6w5x2szegvj5pt4b5nvfu";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>';
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const NFT = "0xbc4ca0eda7647a8ab7c2061c2e118a18a936f13d" as Address.Address;

afterEach(() => vi.unstubAllGlobals());

describe("an avatar record that is a URI", () => {
  const records: { readonly [record: string]: string | null } = {
    "https://example.com/me.png": "https://example.com/me.png",
    [`ipfs://${CID}`]: `https://ipfs.io/ipfs/${CID}`,
    [`ipfs://${CID_V1}/me.png`]: `https://ipfs.io/ipfs/${CID_V1}/me.png`,
    [`ipfs://ipfs/${CID}`]: `https://ipfs.io/ipfs/${CID}`,
    // a content identifier alone
    [CID]: `https://ipfs.io/ipfs/${CID}`,
    [`${CID}/me.png`]: `https://ipfs.io/ipfs/${CID}/me.png`,
    // the owner of the name chose a host that has the file
    [`https://my.site/ipfs/${CID}/me.png?v=2`]: `https://my.site/ipfs/${CID}/me.png?v=2`,
    "https://my.site/ipns/example.eth/me.png": "https://my.site/ipns/example.eth/me.png",
    "ipns://example.eth/me.png": "https://ipfs.io/ipns/example.eth/me.png",
    "ar://rgW4h3ffQQzOD8ynnwdl3_YlHxtssqV3aXOregPr7yI":
      "https://arweave.net/rgW4h3ffQQzOD8ynnwdl3_YlHxtssqV3aXOregPr7yI",
    "ar://rgW4h3ff/me.png": "https://arweave.net/rgW4h3ff/me.png",
    [PNG]: PNG,
    // SVG written out, alone or as a data URI, becomes a base64 data URI
    [SVG]: `data:image/svg+xml;base64,${btoa(SVG)}`,
    [`data:image/svg+xml,${SVG}`]: `data:image/svg+xml;base64,${btoa(SVG)}`,
    [`data:image/svg+xml;utf8,${SVG}`]: `data:image/svg+xml;base64,${btoa(SVG)}`,
    // what points nowhere
    "javascript:alert(1)": null,
    "data:text/plain,hello": null,
    "#": null,
  };

  it.effect.each(Object.entries(records))("%s", ([record, expected]) =>
    Effect.gen(function* () {
      const { avatar, reads, requests } = yield* ours({ record });
      assert.strictEqual(avatar, expected);
      assert.strictEqual(yield* Effect.promise(() => viems({ record })), expected);
      // the record was read, and nothing else was asked of anyone: the URL itself is not
      assert.strictEqual(reads.length, 1);
      assert.deepStrictEqual(requests, []);
    }),
  );

  it.effect("goes through the gateways the layer was given", () =>
    Effect.gen(function* () {
      const gateways = { ipfs: "https://ipfs.example/", arweave: "https://ar.example" };
      const records = {
        [`ipfs://${CID}/me.png`]: `https://ipfs.example/ipfs/${CID}/me.png`,
        [`https://my.site/ipfs/${CID}/me.png`]: `https://ipfs.example/ipfs/${CID}/me.png`,
        "https://my.site/ipns/example.eth": "https://ipfs.example/ipns/example.eth",
        "ar://rgW4h3ff/me.png": "https://ar.example/rgW4h3ff/me.png",
        "https://arweave.net/rgW4h3ff": "https://ar.example/rgW4h3ff",
      };
      for (const [record, expected] of Object.entries(records)) {
        assert.strictEqual((yield* ours({ record, gateways })).avatar, expected);
        assert.strictEqual(yield* Effect.promise(() => viems({ record, gateways })), expected);
      }
    }),
  );

  it.effect("names a gateway of the layer to no other server", () =>
    Effect.gen(function* () {
      const gateways = { arweave: "https://ar.example/of-the-program" };
      for (const record of [
        "https://my.site/me.png?from=https://arweave.net/rgW4h3ff",
        "https://arweave.net.my.site/me.png",
        "https://arweave.net@my.site/me.png",
      ]) {
        assert.strictEqual((yield* ours({ record, gateways })).avatar, record);
      }
    }),
  );

  it.effect("is not given when it is no image a page can load", () =>
    Effect.gen(function* () {
      const page = `data:text/html;base64,${btoa("<script>alert(1)</script>")}`;
      // viem gives back any record that starts with `http` or `data:`, and JSON as it is written
      for (const uri of [
        "httpx://example.com",
        '{"image":"https://example.com/me.png"}',
        "http://example.com/me.png",
        "http://192.168.1.1/restart",
        "https:example.com",
        page,
        `data:application/json;base64,${btoa("{}")}`,
        `data:;base64,${btoa("a")}`,
      ]) {
        assert.strictEqual((yield* ours({ record: uri })).avatar, null, uri);
        const tokenUri = `data:application/json;base64,${btoa(JSON.stringify({ image: uri }))}`;
        const record = `eip155:1/erc721:${NFT}/42`;
        assert.strictEqual((yield* ours({ record, tokenUri })).avatar, null, uri);
      }
    }),
  );

  it.effect("is on a gateway without https only when the program names that one", () =>
    Effect.gen(function* () {
      const gateways = { ipfs: "http://localhost:8080", arweave: "http://localhost:1984" };
      for (const [record, expected] of [
        [`ipfs://${CID}`, `http://localhost:8080/ipfs/${CID}`],
        [`http://my.site/ipfs/${CID}`, `http://localhost:8080/ipfs/${CID}`],
        ["ar://rgW4h3ff", "http://localhost:1984/rgW4h3ff"],
        ["http://localhost:1984/admin", null],
      ] as const) {
        assert.strictEqual((yield* ours({ record, gateways })).avatar, expected);
      }
    }),
  );
});

describe("an avatar record that names a token", () => {
  const erc721 = `eip155:1/erc721:${NFT}/42`;
  const erc1155 = `eip155:1/erc1155:${NFT}/42`;
  const json = (metadata: object) => ({ body: JSON.stringify(metadata) });
  const onchain = (metadata: object) =>
    `data:application/json;base64,${btoa(JSON.stringify(metadata))}`;

  const scenarios: { readonly [name: string]: readonly [Scenario, string | null] } = {
    "an ERC-721 whose metadata names an image": [
      {
        record: erc721,
        tokenUri: "https://api.test/42",
        metadata: json({ image: "https://img.test/42.png" }),
      },
      "https://img.test/42.png",
    ],
    "metadata and image on IPFS": [
      {
        record: erc721,
        tokenUri: `ipfs://${CID}/42.json`,
        metadata: json({ image: `ipfs://${CID}/42.png` }),
      },
      `https://ipfs.io/ipfs/${CID}/42.png`,
    ],
    "metadata and image on a host of their own that serves IPFS": [
      {
        record: erc721,
        tokenUri: `https://nft.test/ipfs/${CID}/42.json`,
        metadata: json({ image: `https://nft.test/ipfs/${CID}/42.png` }),
      },
      `https://nft.test/ipfs/${CID}/42.png`,
    ],
    "an ERC-1155, whose URI is a template": [
      {
        record: erc1155,
        tokenUri: "https://api.test/{id}.json",
        metadata: json({ image_url: "https://img.test/a.png" }),
      },
      "https://img.test/a.png",
    ],
    "the namespace in capitals, the record as a DID": [
      {
        record: `did:nft:eip155:1_ERC721:${NFT}_42`,
        tokenUri: "https://api.test/42",
        metadata: json({ image: PNG }),
      },
      PNG,
    ],
    "metadata onchain, as base64": [{ record: erc721, tokenUri: onchain({ image: PNG }) }, PNG],
    "metadata onchain, written out": [
      { record: erc721, tokenUri: JSON.stringify({ image: "ar://rgW4h3ff/42.png" }) },
      "https://arweave.net/rgW4h3ff/42.png",
    ],
    "an image that is SVG written out": [
      { record: erc721, tokenUri: onchain({ image_data: SVG }) },
      `data:image/svg+xml;base64,${btoa(SVG)}`,
    ],
    "a token that cannot be read": [{ record: erc721 }, null],
    "metadata that is not JSON": [
      { record: erc721, tokenUri: "https://api.test/42", metadata: { body: "<html>" } },
      null,
    ],
    "metadata that names no image": [
      { record: erc721, tokenUri: "https://api.test/42", metadata: json({ name: "42" }) },
      null,
    ],
    "an image that points nowhere": [
      {
        record: erc721,
        tokenUri: "https://api.test/42",
        metadata: json({ image: "javascript:alert(1)" }),
      },
      null,
    ],
    "a standard that is neither": [
      { record: `eip155:1/erc20:${NFT}/42`, tokenUri: "https://api.test/42" },
      null,
    ],
    "a standard with the name of what every object has": [
      { record: `eip155:1/constructor:${NFT}/42`, tokenUri: "https://api.test/42" },
      null,
    ],
    "a standard with the name of what every object comes from": [
      { record: `eip155:1/__proto__:${NFT}/42`, tokenUri: "https://api.test/42" },
      null,
    ],
    "a record that names no token": [
      { record: "eip155:1/erc721", tokenUri: "https://api.test/42" },
      null,
    ],
  };

  it.effect.each(Object.entries(scenarios))("%s", ([, [scenario, expected]]) =>
    Effect.gen(function* () {
      assert.strictEqual((yield* ours(scenario)).avatar, expected);
      assert.strictEqual(yield* Effect.promise(() => viems(scenario)), expected);
    }),
  );

  /** The function a read called, by its selector. */
  const selectorOf = (request: Call.Request) => request.data.slice(0, 10);

  it.effect("reads tokenURI(id) of an ERC-721, then asks for its metadata, and nothing else", () =>
    Effect.gen(function* () {
      const [scenario] = scenarios["an ERC-721 whose metadata names an image"]!;
      const { reads, requests } = yield* ours(scenario);
      assert.deepStrictEqual(reads[1], {
        to: NFT,
        // tokenURI(uint256)
        data: `0xc87b56dd${(42).toString(16).padStart(64, "0")}`,
        block: "latest",
        batch: true,
        follow: false,
      });
      assert.deepStrictEqual(requests, [
        { method: "GET", url: "https://api.test/42", body: undefined, headers: {} },
      ]);
    }),
  );

  it.effect(
    "reads uri(id) of an ERC-1155, and writes the id in its template as 64 hex digits",
    () =>
      Effect.gen(function* () {
        const metadata = json({ image: PNG });
        for (const template of ["https://api.test/{id}.json", "https://api.test/0x{id}.json"]) {
          const { reads, requests } = yield* ours({
            record: erc1155,
            tokenUri: template,
            metadata,
          });
          // uri(uint256)
          assert.strictEqual(selectorOf(reads[1]!), "0x0e89341c");
          assert.strictEqual(requests[0]!.url, `https://api.test/${"0".repeat(62)}2a.json`);
        }
      }),
  );

  it.effect(
    "writes the id in place of every `{id}`, of the metadata's address and the image's",
    () =>
      Effect.gen(function* () {
        const drawn = (id: string) => SVG.replace("<circle", `<text>${id}</text><circle`);
        for (const [record, id] of [
          [erc1155, `${"0".repeat(62)}2a`],
          [erc721, "42"],
        ] as const) {
          const tokenUri = "https://api.test/{id}/{id}.json";
          const image = "https://img.test/{id}/{id}.png";
          const { avatar, requests } = yield* ours({ record, tokenUri, metadata: json({ image }) });
          assert.strictEqual(requests[0]!.url, `https://api.test/${id}/${id}.json`);
          assert.strictEqual(avatar, `https://img.test/${id}/${id}.png`);
          // metadata onchain is one JSON for every token too
          const inline = yield* ours({ record, tokenUri: onchain({ image }) });
          assert.strictEqual(inline.avatar, `https://img.test/${id}/${id}.png`);
          const svg = yield* ours({ record, tokenUri: onchain({ image_data: drawn("{id}") }) });
          assert.strictEqual(svg.avatar, `data:image/svg+xml;base64,${btoa(drawn(id))}`);
        }
      }),
  );

  it.effect("a text longer than a URL is given as it is, however often `{id}` is in it", () =>
    Effect.gen(function* () {
      // 64 digits in place of each four characters
      const drawing = (length: number) => `<svg>${"{id}".repeat((length - 5) / 4)}`.padEnd(length);
      const given = (image_data: string) =>
        Effect.map(ours({ record: erc1155, tokenUri: onchain({ image_data }) }), ({ avatar }) =>
          atob(avatar!.replace("data:image/svg+xml;base64,", "")),
        );
      const longest = yield* given(drawing(64 * 1024));
      assert.isFalse(longest.includes("{id}"));
      assert.isBelow(longest.length, 1024 * 1024 + 1);
      const over = drawing(64 * 1024 + 1);
      assert.strictEqual(yield* given(over), over);
    }),
  );

  it.effect("does not read a token of another chain than the one the names are on", () =>
    Effect.gen(function* () {
      const scenario = { record: `eip155:137/erc721:${NFT}/42`, tokenUri: "https://api.test/42" };
      const { avatar, reads } = yield* ours(scenario);
      assert.strictEqual(avatar, null);
      assert.strictEqual(reads.length, 1);
      // on that chain, it is read
      const there = yield* ours({ ...scenario, chainId: 137, metadata: json({ image: PNG }) });
      assert.strictEqual(there.avatar, PNG);
    }),
  );

  it.effect("asks for metadata over https only, and wants an answer that is one", () =>
    Effect.gen(function* () {
      const metadata = json({ image: PNG });
      const plain = yield* ours({ record: erc721, tokenUri: "http://api.test/42", metadata });
      assert.strictEqual(plain.avatar, null);
      assert.deepStrictEqual(plain.requests, []);
      const missing = yield* ours({
        record: erc721,
        tokenUri: "https://api.test/42",
        metadata: { ...metadata, status: 404 },
      });
      assert.strictEqual(missing.avatar, null);
    }),
  );

  it.effect("asks for metadata on the hosts the layer names, and on none with an address", () =>
    Effect.gen(function* () {
      const at = (tokenUri: string, hosts?: ReadonlyArray<string>) =>
        ours({
          record: erc721,
          tokenUri,
          metadata: json({ image: PNG }),
          ...(hosts && { hosts }),
        });
      const allowed = ["api.test"];
      assert.strictEqual((yield* at("https://api.test/42", allowed)).avatar, PNG);
      for (const refused of [
        yield* at("https://elsewhere.test/42", allowed),
        yield* at(`ipfs://${CID}`, allowed),
        yield* at("https://10.0.0.1/42"),
      ]) {
        assert.strictEqual(refused.avatar, null);
        assert.deepStrictEqual(refused.requests, []);
      }
    }),
  );

  /** A client of the program's own, which is not `fetch`: it gives a redirect as it came. */
  const plain = (answer: (url: string) => Response, asked: Array<string>) =>
    Layer.succeed(HttpClient.HttpClient)(
      HttpClient.make((request, url) =>
        Effect.sync(() => {
          asked.push(url.href);
          return HttpClientResponse.fromWeb(request, answer(url.href));
        }),
      ),
    );

  const fetching = (answer: (url: string) => Response, asked: Array<string>) =>
    MockFetch.make(({ url }) =>
      Effect.sync(() => {
        asked.push(url);
        return answer(url);
      }),
    );

  /** The avatar of a token whose metadata is at `ar://rgW4h3ff/42.json`. */
  const over = (layer: Layer.Layer<HttpClient.HttpClient>, hosts?: ReadonlyArray<string>) =>
    Ens.avatar("a.eth").pipe(
      Effect.provide(
        Names.make({
          answer: (_, index) =>
            index === 0 ? Names.resolved(text(erc721)) : text("ar://rgW4h3ff/42.json"),
          http: { layer },
          ...(hosts && { hosts }),
        }).layer,
      ),
    );

  const first = "https://arweave.net/rgW4h3ff/42.json";
  const metadata = () => new Response(json({ image: PNG }).body);
  const to = (location: string) => new Response(null, { status: 302, headers: { location } });

  describe.each([
    ["fetch", fetching],
    ["a client that is not fetch", plain],
  ] as const)("metadata behind a redirect, asked with %s", (_, client) => {
    it.effect("is followed to another domain, and to a path there", () =>
      Effect.gen(function* () {
        const asked: Array<string> = [];
        const answers: Record<string, () => Response> = {
          [first]: () => to("https://sandbox.test/a/42.json"),
          "https://sandbox.test/a/42.json": () => to("../b/42.json"),
          "https://sandbox.test/b/42.json": metadata,
        };
        const avatar = yield* over(client((url) => answers[url]!(), asked));
        assert.deepStrictEqual(avatar, Option.some(PNG));
        assert.deepStrictEqual(asked, Object.keys(answers));
      }),
    );

    it.effect.each([
      "http://sandbox.test/42.json",
      "https://169.254.169.254/latest",
      "https://metadata/42.json",
    ])("is not asked at %s", (location) =>
      Effect.gen(function* () {
        const asked: Array<string> = [];
        const layer = client((url) => (url === first ? to(location) : metadata()), asked);
        assert.deepStrictEqual(yield* over(layer), Option.none());
        assert.deepStrictEqual(asked, [first]);
      }),
    );

    it.effect("is given up after five", () =>
      Effect.gen(function* () {
        const asked: Array<string> = [];
        assert.deepStrictEqual(yield* over(client(() => to(first), asked)), Option.none());
        assert.lengthOf(asked, 6);
      }),
    );

    it.effect("is not followed when the layer names its hosts", () =>
      Effect.gen(function* () {
        const asked: Array<string> = [];
        const layer = client((url) => (url === first ? to(`${first}?2`) : metadata()), asked);
        assert.deepStrictEqual(yield* over(layer, ["arweave.net"]), Option.none());
        assert.deepStrictEqual(asked, [first]);
      }),
    );
  });

  it.effect("in a page, which is not told where a redirect leads, the browser follows it", () =>
    Effect.gen(function* () {
      const asked: Array<readonly [string, RequestInit]> = [];
      const layer = MockFetch.make(({ init, url }) =>
        Effect.sync(() => {
          asked.push([url, init]);
          return init.redirect === "manual" ? MockFetch.opaque() : metadata();
        }),
      );
      assert.deepStrictEqual(yield* over(layer), Option.some(PNG));
      assert.deepStrictEqual(
        asked.map(([url, { credentials, redirect }]) => [url, credentials, redirect]),
        [
          [first, "omit", "manual"],
          [first, "omit", "follow"],
        ],
      );
      assert.deepStrictEqual(yield* over(layer, ["arweave.net"]), Option.none());
      assert.lengthOf(asked, 3);
    }),
  );

  it.effect("a chain that is not written in digits alone names no token", () =>
    Effect.gen(function* () {
      for (const chain of ["1abc", "0x1", "1.0", " 1", "", "9007199254740993"]) {
        const record = `eip155:${chain}/erc721:${NFT}/42`;
        const { avatar, reads } = yield* ours({ record, tokenUri: "https://api.test/42" });
        assert.strictEqual(avatar, null, chain);
        // the token is not asked
        assert.strictEqual(reads.length, 1, chain);
      }
    }),
  );

  it.effect("a standard that is none names no token, whatever its word", () =>
    Effect.gen(function* () {
      for (const standard of ["erc20", "constructor", "__proto__"]) {
        const record = `eip155:1/${standard}:${NFT}/42`;
        const { avatar, reads } = yield* ours({ record, tokenUri: "https://api.test/42" });
        assert.strictEqual(avatar, null, standard);
        assert.strictEqual(reads.length, 1, standard);
      }
    }),
  );

  it.effect("a contract address with a wrong checksum names no token", () =>
    Effect.gen(function* () {
      const record = `eip155:1/erc721:${NFT.replace("bc4ca", "BC4CA")}/42`;
      const { avatar, reads } = yield* ours({ record, tokenUri: "https://api.test/42" });
      assert.strictEqual(avatar, null);
      assert.strictEqual(reads.length, 1);
    }),
  );
});

describe("the record itself", () => {
  it.effect("fails as a text record fails: only what comes after it gives none", () =>
    Effect.gen(function* () {
      const names = Names.make({ answer: () => reverted() });
      const error = yield* Effect.flip(Effect.provide(Ens.avatar("a.eth"), names.layer));
      assert.strictEqual((error as Ens.Error).reason._tag, "Resolver");
    }),
  );
});
