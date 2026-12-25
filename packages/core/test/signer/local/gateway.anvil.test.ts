import { assert } from "@effect/vitest";
import { Duration, Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { anvil as local } from "../../../src/chains.ts";
import { Transport, Tx } from "../../../src/index.ts";
import { AnvilNode } from "../../../src/testing.ts";
import { anvil } from "../../harness/anvil.ts";
import { lies } from "../lies.ts";
import { hurry } from "./hurry.ts";
import { Alice, alice, bob, mined, pay } from "./kit.ts";

// A gateway in front of a node, over HTTP: the node takes the transaction, and the gateway answers
// something else. The payment is made once, whatever is said of it.

/** What a gateway answers a transaction with, once. */
interface Answer {
  readonly status: number;
  readonly body: string;
}

const error = (status: number, code: number, message: string): Answer => ({
  status,
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code, message } }),
});

/**
 * The servers of a test, by host. Each passes on what it is asked to the anvil of the test, and
 * answers the first transactions with what it was given instead. One that is not `behind` passes
 * no transaction on.
 */
const servers = (
  url: string,
  hosts: Readonly<Record<string, { readonly behind: boolean; readonly answers: Array<Answer> }>>,
) => {
  const decoder = new TextDecoder();
  return Layer.succeed(HttpClient.HttpClient)(
    HttpClient.make((request) =>
      Effect.promise(async () => {
        const text = decoder.decode((request.body as { body: Uint8Array }).body);
        const { method, id } = JSON.parse(text);
        const { answers, behind } = hosts[new URL(request.url).host]!;
        const answer = method === "eth_sendRawTransaction" ? answers.shift() : undefined;
        const passed =
          answer === undefined || behind
            ? await (
                await fetch(url, {
                  method: "POST",
                  body: text,
                  headers: { "content-type": "application/json" },
                })
              ).text()
            : "";
        const { status, body } = answer ?? { status: 200, body: passed };
        return HttpClientResponse.fromWeb(
          request,
          new Response(body.replace('"id":1', `"id":${id}`), { status }),
        );
      }),
    ),
  );
};

const said = ({ code, message }: { readonly code: number; readonly message: string }) =>
  error(200, code, message);

/** In words that nobody knows, as many times as the same bytes go out. */
const unknown = Array.from({ length: 5 }, () => error(200, -32000, "a sentence nobody knows"));

const send = Tx.send(pay(bob.address, 7n));

type Through = readonly [
  connector: Transport.Connector<HttpClient.HttpClient, any>,
  hosts: Parameters<typeof servers>[1],
];

/** Sends one payment through these servers. */
const sending = (...[connector, hosts]: Through) =>
  Effect.flatMap(AnvilNode.AnvilNode, ({ httpUrl }) =>
    send.pipe(
      Effect.provide(
        Transport.layer(local.pipe(connector)).pipe(Layer.provide(servers(httpUrl, hosts))),
      ),
    ),
  );

/** The same, which ends with its receipt: the account made one transaction. */
const through = (...way: Through) =>
  Effect.gen(function* () {
    const receipt = yield* sending(...way);
    assert.strictEqual(receipt.status, "success");
    assert.strictEqual(yield* mined(alice.address), 1);
  }).pipe(Effect.provide(Alice), hurry);

anvil("a gateway that answers for a node", (it) => {
  for (const answer of [
    error(504, -32015, "gateway timeout"),
    error(200, -32002, "request timed out"),
    error(200, -32603, "upstream request timeout"),
    error(200, -32000, "context deadline exceeded"),
    { status: 502, body: "<html>Bad Gateway</html>" },
    ...lies.map(said),
    ...[-32502, -32503, -32504].map((code) => error(200, code, "a code of bundlers")),
    unknown[0]!,
  ]) {
    it.effect(`HTTP ${answer.status} ${answer.body.slice(0, 90)}: paid once`, () =>
      through(Transport.http("http://gateway.test"), {
        "gateway.test": { behind: true, answers: [answer] },
      }),
    );
  }

  for (const answer of [
    { status: 429, body: "slow down" },
    error(200, -32000, "insufficient funds for gas * price + value"),
    error(200, -32000, "transaction underpriced"),
  ]) {
    it.effect(`and the next server of the list, which says ${answer.body.slice(0, 90)}`, () =>
      through(
        Transport.fallback([
          Transport.http("http://gateway.test"),
          Transport.http("http://other.test"),
        ]),
        {
          "gateway.test": { behind: true, answers: [{ status: 502, body: "" }] },
          "other.test": { behind: false, answers: [answer] },
        },
      ),
    );
  }

  const one = Transport.http("http://gateway.test");
  const other = Transport.http("http://other.test");
  const ways = {
    "one server": one,
    "a fallback": Transport.fallback([one, other]),
    "a weighted list": Transport.weighted([
      [one, 1],
      [other, 1],
    ]),
  };
  for (const [name, connector] of Object.entries(ways)) {
    it.effect(`words that nobody knows, each time, over ${name}: paid once`, () =>
      through(connector, {
        "gateway.test": { behind: true, answers: [...unknown] },
        "other.test": { behind: true, answers: [...unknown] },
      }),
    );

    it.effect(
      `words that nobody knows, of a node that refuses, over ${name}: nothing was sent`,
      () =>
        Effect.gen(function* () {
          const hosts = {
            "gateway.test": { behind: false, answers: [...unknown] },
            "other.test": { behind: false, answers: [...unknown] },
          };
          const [took, failure] = yield* Effect.timed(Effect.flip(sending(connector, hosts)));
          assert.strictEqual(failure._tag, "RpcError");
          assert.include(failure.message, "a sentence nobody knows");
          assert.isBelow(Duration.toMillis(took), 5000);
          assert.strictEqual(yield* mined(alice.address), 0);
        }).pipe(Effect.provide(Alice), hurry),
    );
  }
});
