/** `POST /verify`, with nodes that this test plays. `wallets.test.ts` has a passkey and a Safe on a chain. */
import { Effect, Layer } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import { describe, expect, test } from "vite-plus/test";
import { Signer, SignOnly, Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { TestSigner } from "@ethect/core/testing";
import { TEXT } from "../src/programs/sign.ts";
import { verify } from "../src/programs/verify.ts";

const [ALICE, BOB] = TestSigner.accounts;
const sign = (text: string) =>
  Effect.runPromise(
    Signer.signMessage(text).pipe(Effect.provide(SignOnly.privateKey(TestSigner.keys[0]))),
  );
const signature = await sign(TEXT);

/** What the contract that checks a signature answers. */
const YES = "0x01";
const NO = "0x00";
const nodes = { base: "https://base.example/", mainnet: "https://mainnet.example/" };

/** Sends a body to the server. A node with no answer has gone away. */
const post = async (body: unknown, answers: { base?: string; mainnet?: string } = {}) => {
  const asked = new Set<string>();
  const Internet = Layer.succeed(FetchHttpClient.Fetch, async (input, init) => {
    const { url } = new Request(input);
    asked.add(url);
    const isBase = url === nodes.base;
    const answer = isBase ? answers.base : answers.mainnet;
    if (answer === undefined) throw new TypeError("Failed to fetch");
    const { id, method } = await new Response(init!.body).json();
    const result = method === "eth_chainId" ? (isBase ? "0x2105" : "0x1") : answer;
    return Response.json({ jsonrpc: "2.0", id, result });
  });
  const Nodes = Transport.chains([
    base.pipe(Transport.http(nodes.base)),
    mainnet.pipe(Transport.http(nodes.mainnet)),
  ]);
  const services = Layer.provideMerge(Nodes, FetchHttpClient.layer).pipe(Layer.provide(Internet));
  const { handler } = HttpRouter.toWebHandler(
    HttpRouter.add("POST", "/verify", verify.pipe(Effect.provide(services))),
    { disableLogger: true },
  );
  const request = { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) };
  const response = await handler(new Request("https://app.example/verify", request));
  return { status: response.status, body: await response.text(), asked: [...asked].sort() };
};

const says = (isGood: boolean, asked = Object.values(nodes)) => ({
  status: 200,
  body: JSON.stringify({ isGood }),
  asked,
});

describe("the server says who signed", () => {
  test("by the signature alone, for a key", async () => {
    expect(await post({ address: ALICE, signature })).toEqual(says(true, []));
  });

  test("by asking the networks of the page, for any other account", async () => {
    const claim = { address: BOB, signature };
    expect(await post(claim, { base: NO, mainnet: YES })).toMatchObject({ body: says(true).body });
    expect(await post(claim, { base: NO, mainnet: NO })).toEqual(says(false));
  });

  test("and that it does not know, where a network is away and none says yes", async () => {
    const claim = { address: BOB, signature };
    expect(await post(claim, { mainnet: YES })).toMatchObject({ body: says(true).body });
    expect(await post(claim, { mainnet: NO })).toMatchObject({ status: 503, body: "" });
  });

  test("of its own text, on its own networks, whatever the request says", async () => {
    const message = "I owe you";
    const claim = {
      address: ALICE,
      signature: await sign(message),
      message,
      chainId: 5,
      rpcUrl: "https://node.example/",
    };
    expect(await post(claim, { base: NO, mainnet: NO })).toEqual(says(false));
  });

  test("of a claim, and of nothing else", async () => {
    const refused = { status: 400, body: "", asked: [] };
    for (const body of [
      "",
      "a text",
      {},
      { address: ALICE },
      { address: "0x1234", signature },
      { address: ALICE, signature: "yes" },
      { address: ALICE, signature: `0x${"00".repeat(9_000)}` }, // more than 16 KiB
    ])
      expect(await post(body, { base: YES, mainnet: YES })).toEqual(refused);
  });
});
