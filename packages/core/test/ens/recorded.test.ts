import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { afterEach, vi } from "vite-plus/test";
import { createPublicClient, custom, RpcRequestError } from "viem";
import { mainnet } from "viem/chains";
import { normalize, toCoinType } from "viem/ens";
import { type Answer, answerOf, type Lookup, lookups } from "./lookups.ts";
import * as Recorded from "./recorded.ts";

const recordings = Recorded.all();

describe("recorded lookups", () => {
  it("every lookup of the list is recorded, and nothing else", () => {
    assert.deepStrictEqual(
      recordings.map(({ file }) => file).toSorted(),
      Object.keys(lookups).toSorted(),
    );
    for (const { file, lookup } of recordings) assert.deepStrictEqual(lookup, lookups[file]);
    assert.isAtLeast(recordings.length, 30);
  });

  for (const recording of recordings) {
    it.effect(`${recording.file}: the answer recorded, from the requests recorded`, () =>
      Effect.gen(function* () {
        const names = Recorded.replay(recording);
        const answer = yield* Effect.provide(answerOf(recording.lookup), names.layer);
        assert.deepStrictEqual(answer, recording.answer);
        // and not one request less: the same requests were made
        assert.deepStrictEqual(names.unasked(), []);
      }),
    );
  }
});

/**
 * viem, answered from a recording: its transport and `fetch` are both scripted. viem asks an
 * avatar's URL with HEAD before it gives it, which nothing here does: that one request is
 * answered as an image, and is not counted.
 */
const viem = ({ calls, fetches }: Recorded.Recording) => {
  const node = Recorded.table(calls.filter(({ request }) => request.method === "eth_call"));
  const servers = Recorded.table(fetches);
  const client = createPublicClient({
    chain: mainnet,
    transport: custom(
      {
        request: async ({ method, params }: Recorded.Call["request"]) => {
          const body = { method, params };
          const { result, error } = node.answer(body);
          if (error) throw new RpcRequestError({ body, error: error as never, url: "node.test" });
          return result;
        },
      },
      { retryCount: 0 },
    ),
  });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    if (method === "HEAD") return new Response(null, { headers: { "content-type": "image/png" } });
    const body = init.body ? { body: JSON.parse(init.body as string) } : {};
    const { status, type, body: text } = servers.answer({ method, url, ...body });
    return new Response(text, { status, headers: { "content-type": type } });
  });
  return { client, unasked: () => [...node.unasked(), ...servers.unasked()] };
};

/** The same lookup through viem, which is given the name normalised. */
const viemAnswer = async (
  client: ReturnType<typeof viem>["client"],
  { lookup, args }: Lookup,
): Promise<Answer> => {
  // viem takes a coin type: the one of the chain, as its own `toCoinType` gives it
  const coinType = (options?: { chainId: number }) =>
    options === undefined ? {} : { coinType: toCoinType(options.chainId) };
  switch (lookup) {
    case "address":
      return client
        .getEnsAddress({ name: normalize(args[0]), ...coinType(args[1]) })
        .then((address) => address?.toLowerCase() ?? null);
    case "coin":
      return client.getEnsAddress({ name: normalize(args[0]), coinType: BigInt(args[1]) });
    case "name":
      return client.getEnsName({ address: args[0] as `0x${string}`, ...coinType(args[1]) });
    case "text":
      return client.getEnsText({ name: normalize(args[0]), key: args[1] });
    case "avatar":
      return client.getEnsAvatar({ name: normalize(args[0]) });
  }
};

describe("recorded lookups, through viem", () => {
  afterEach(() => vi.unstubAllGlobals());

  for (const recording of recordings) {
    it(`${recording.file}: viem makes the same requests and gives the same answer`, async () => {
      const { client, unasked } = viem(recording);
      // a request that was not recorded throws, so this also says viem asked nothing else
      assert.deepStrictEqual(await viemAnswer(client, recording.lookup), recording.answer);
      assert.deepStrictEqual(unasked(), []);
    });
  }
});
