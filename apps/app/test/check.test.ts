/** Who signed: `check`, which the page runs, and the same on a server. This test plays the nodes. */
import { Effect, Layer, Logger } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import { describe, expect, test } from "vite-plus/test";
import { Signer, SignOnly, Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { TestSigner } from "@ethect/core/testing";
import { check } from "../src/programs/check.ts";
import { verify } from "../src/programs/server.ts";
import { TEXT } from "../src/programs/sign.ts";

const [ALICE, BOB] = TestSigner.accounts;
const sign = (text: string) =>
  Effect.runPromise(
    Signer.signMessage(text).pipe(Effect.provide(SignOnly.privateKey(TestSigner.keys[0]))),
  );
const signature = await sign(TEXT);
/** Bob signed nothing: what the page is given for him is a yes of his contract, or a no. */
const asBob = { address: BOB, signature };

/** What the contract that checks a signature answers. */
const YES = "0x01";
const NO = "0x00";
const nodes = { base: "https://base.example/", mainnet: "https://mainnet.example/" };
type Answers = { readonly base?: string; readonly mainnet?: string };

/** Two networks, and who was asked. A node with no answer has gone away. */
const play = (answers: Answers) => {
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
  ]).pipe(Layer.provide(FetchHttpClient.layer), Layer.provide(Internet));
  return { Nodes, asked };
};

describe("the page says who signed", () => {
  const says = async (signed: Parameters<typeof check>[0], answers: Answers = {}) => {
    const { Nodes, asked } = play(answers);
    const said = check(signed).pipe(
      Effect.catch(({ _tag }) => Effect.succeed(_tag)),
      Effect.provide(Nodes),
    );
    return { said: await Effect.runPromise(said), asked: [...asked] };
  };

  test("by the signature alone, for a key, wherever its wallet is", async () => {
    for (const chainId of [base.id, 5]) {
      const signed = { address: ALICE, chainId, signature };
      expect(await says(signed)).toEqual({ said: true, asked: [] });
    }
  });

  test("by asking a smart account, on the network of its wallet alone", async () => {
    const answers = { base: YES, mainnet: NO };
    const onBase = { ...asBob, chainId: base.id };
    const onMainnet = { ...asBob, chainId: mainnet.id };
    expect(await says(onBase, answers)).toEqual({ said: true, asked: [nodes.base] });
    expect(await says(onMainnet, answers)).toEqual({ said: false, asked: [nodes.mainnet] });
  });

  test("and that it does not know, where nobody can be asked", async () => {
    const onBase = { ...asBob, chainId: base.id };
    expect(await says(onBase, { mainnet: YES })).toMatchObject({ said: "TransportError" });
    const elsewhere = { ...asBob, chainId: 5 };
    expect(await says(elsewhere)).toEqual({ said: "TransportUnknownChain", asked: [] });
  });
});

describe("a server says it too", () => {
  /** Sends a body to it. */
  const post = async (body: unknown, answers: Answers = {}) => {
    const { Nodes, asked } = play(answers);
    const logged: Array<string> = [];
    const Log = Logger.layer([Logger.make(({ message }) => logged.push(String(message)))]);
    const { handler } = HttpRouter.toWebHandler(
      HttpRouter.add("POST", "/verify", verify.pipe(Effect.provide([Nodes, Log]))),
      { disableLogger: true },
    );
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const request = new Request("https://app.example/verify", { method: "POST", body: text });
    const response = await handler(request);
    return { status: response.status, body: await response.text(), asked: [...asked], logged };
  };
  const says = (isGood: boolean, asked: ReadonlyArray<string>) => ({
    status: 200,
    body: JSON.stringify({ isGood }),
    asked,
    logged: [],
  });

  test("yes, no, and that a node did not answer", async () => {
    const claim = { ...asBob, chainId: base.id };
    expect(await post({ ...claim, address: ALICE })).toEqual(says(true, []));
    expect(await post(claim, { base: YES })).toEqual(says(true, [nodes.base]));
    expect(await post(claim, { base: NO })).toEqual(says(false, [nodes.base]));
    const refused = await post(claim);
    expect(refused).toMatchObject({ status: 503, body: "" });
    expect(refused.logged.join()).toContain("base.example");
  });

  test("of its own text, by its own nodes, whatever the request says", async () => {
    const message = "I owe you";
    const claim = {
      address: ALICE,
      chainId: base.id,
      signature: await sign(message),
      message,
      rpcUrl: "https://node.example/",
    };
    expect(await post(claim, { base: NO })).toEqual(says(false, [nodes.base]));
  });

  test("of a claim, and of nothing else", async () => {
    const claim = { address: ALICE, chainId: base.id, signature };
    for (const body of [
      "",
      "a text",
      {},
      { address: ALICE },
      { ...claim, address: "0x1234" },
      { ...claim, signature: "yes" },
      { ...claim, chainId: "base" },
      { ...claim, address: BOB, chainId: 5 }, // a network it does not have
      { ...claim, signature: `0x${"00".repeat(9_000)}` }, // more than 16 KiB
    ])
      expect(await post(body, { base: YES, mainnet: YES })).toEqual({
        status: 400,
        body: "",
        asked: [],
        logged: [],
      });
  });
});
