import { assert } from "@effect/vitest";
import {
  Clock,
  Config,
  ConfigProvider,
  Effect,
  Fiber,
  Layer,
  Logger,
  type ManagedRuntime,
} from "effect";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import { anvil as local, base } from "../../src/chains.ts";
import { Address, Call, Transport, TransportError, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { anvil, everyTransport } from "../harness/anvil.ts";
import * as MockFetch from "../harness/mockFetch.ts";
import { programs } from "../harness/page.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";

// The files of `guides/transports`, taken from the page, and the lines of its table of failures. The
// page names mainnet: here it is the chain of the node of the test.

const chains = `export * from "../../../src/chains.ts";
export { anvil as mainnet } from "../../../src/chains.ts";`;

const environment = (variables: Record<string, string>) =>
  Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(variables)));

type Node = Layer.Layer<Transport.Transport | Call.Reader, Transport.UnknownChain>;

const node = Effect.map(
  programs<{ readonly Node: Node }>("guides/transports", ["node.ts"], chains),
  ({ Node }) => Node,
);

const FIRST = "https://first.example";
const SECOND = "https://second.example";
const both = environment({ RPC_URL: FIRST, BACKUP_RPC_URL: SECOND });

/** Two nodes at the URLs of the page, in front of the one of the test. `how` says what each does. */
const gateways = (how: (url: string, body: string) => "answers" | "away" | "loses its answer") =>
  Effect.map(AnvilNode.AnvilNode, ({ httpUrl }) =>
    Effect.provide(
      MockFetch.make(({ url, body }) =>
        Effect.gen(function* () {
          const does = how(url, body);
          if (does === "away") return yield* Effect.fail("no connection");
          const headers = { "content-type": "application/json" };
          const answer = yield* Effect.promise(() =>
            fetch(httpUrl, { method: "POST", headers, body }),
          );
          return does === "answers" ? answer : new Response("Bad Gateway", { status: 502 });
        }),
      ),
    ),
  );

everyTransport("guides/transports: the program does not change", (it) => {
  it.effect("the number of the block, whatever carries it", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Call.blockNumber, yield* Eth.blockNumber());
    }),
  );
});

anvil("guides/transports", (it) => {
  it.effect("height.ts: a node that is down is said, and the program goes on", () =>
    Effect.gen(function* () {
      const { height } = yield* programs<{ readonly height: typeof Call.blockNumber }>(
        "guides/transports",
        ["height.ts"],
      );
      assert.strictEqual(yield* height, yield* Eth.blockNumber());
      const down = Transport.layer(local.pipe(Transport.http(FIRST)));
      const said = yield* height.pipe(Effect.provide(down), yield* gateways(() => "away"));
      assert.strictEqual<unknown>(said, "The node is away");
    }),
  );

  it.effect("node.ts: the second node answers when the first is away", () =>
    Effect.gen(function* () {
      const Node = yield* node;
      const asked: Array<string> = [];
      const height = yield* Call.blockNumber.pipe(
        Effect.provide(Node),
        both,
        yield* gateways((url) => {
          asked.push(url);
          return url.startsWith(FIRST) ? "away" : "answers";
        }),
      );
      assert.strictEqual(height, yield* Eth.blockNumber());
      assert.isTrue(asked[0]!.startsWith(FIRST));
      assert.isTrue(asked.some((url) => url.startsWith(SECOND)));
    }),
  );

  it.effect("node.ts: a payment that reached both nodes is paid once", () =>
    Effect.gen(function* () {
      const Node = yield* node;
      const sentTo: Array<string> = [];
      const nobody = Address.makeUnsafe("0x00000000000000000000000000000000000b0b00");
      const receipt = yield* Tx.send({ to: nobody, value: 7n }).pipe(
        Effect.provide(Alice),
        Effect.provide(Node),
        both,
        // the first node takes the payment, and its answer is lost
        yield* gateways((url, body) => {
          if (!body.includes("eth_sendRawTransaction")) return "answers";
          sentTo.push(new URL(url).origin);
          return url.startsWith(FIRST) ? "loses its answer" : "answers";
        }),
      );
      assert.strictEqual(receipt.status, "success");
      assert.deepStrictEqual(sentTo.slice(0, 2), [FIRST, SECOND]);
      assert.strictEqual(yield* Eth.getBalance(nobody, "latest"), 7n);
    }).pipe(quickly),
  );

  it.effect("node.ts: a variable that is not set stops the program, and is named", () =>
    Effect.gen(function* () {
      const Node = yield* node;
      const { httpUrl } = yield* AnvilNode.AnvilNode;
      const error = yield* Call.blockNumber.pipe(
        Effect.provide(Node),
        environment({ RPC_URL: httpUrl }),
        Effect.flip,
      );
      assert.strictEqual(error._tag, "TransportUnknownChain");
      assert.include(error.message, "BACKUP_RPC_URL");
    }),
  );

  it.effect("paced.ts: at most ten requests leave in any second, and all of them do", () =>
    Effect.gen(function* () {
      const { paced } = yield* programs<{ readonly paced: Transport.Wrap }>("guides/transports", [
        "paced.ts",
      ]);
      const left: Array<number> = [];
      const Node = Transport.layer(
        local.pipe(
          Transport.fromLayer(
            Layer.succeed(Transport.Transport)({
              request: () =>
                Effect.flatMap(Clock.currentTimeMillis, (now) => {
                  left.push(now);
                  return Effect.succeed("0x7a69");
                }),
            }),
          ),
          paced,
        ),
      );
      // the first one, then a crowd at the end of its second: a count that starts again each second
      // lets ten go before that end, and ten after it
      const reading = yield* Effect.all(
        Array.from({ length: 35 }, (_, index) =>
          Effect.delay(Eth.blockNumber(), index === 0 ? 0 : "900 millis"),
        ),
        { concurrency: "unbounded" },
      ).pipe(Effect.provide(Node), Effect.forkChild);
      for (let tenth = 0; tenth < 60; tenth++) yield* TestClock.adjust("100 millis");
      yield* Fiber.join(reading);
      assert.isAtLeast(left.length, 35);
      const inTheSecondAfter = (from: number) =>
        left.filter((at) => at >= from && at < from + 1000).length;
      assert.isAtMost(Math.max(...left.map(inTheSecondAfter)), 10);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("logged.ts: it says which of the two answered, and no URL", () =>
    Effect.gen(function* () {
      const { Node } = yield* programs<{ readonly Node: Node }>(
        "guides/transports",
        ["logged.ts"],
        chains,
      );
      const said: Array<string> = [];
      const log = Logger.make(({ message }) => void said.push(String(message)));
      const read = (isDown: boolean) =>
        Effect.gen(function* () {
          yield* Call.blockNumber.pipe(
            Effect.provide(Node),
            both,
            yield* gateways((url) => (isDown && url.startsWith(FIRST) ? "away" : "answers")),
            Effect.provide(Logger.layer([log])),
          );
          // the chain is checked beside the first request, and either may be answered first
          return said.splice(0).filter((line) => line.endsWith("eth_blockNumber"));
        });
      assert.deepStrictEqual(
        [yield* read(false), yield* read(true)],
        [
          ["<redacted:RPC_URL> answered eth_blockNumber"],
          ["<redacted:BACKUP_RPC_URL> answered eth_blockNumber"],
        ],
      );
    }),
  );

  it.effect("a node of another chain gives no answer, and its URL is in no failure", () =>
    Effect.gen(function* () {
      const { httpUrl } = yield* AnvilNode.AnvilNode;
      const error = yield* Call.blockNumber.pipe(
        Effect.provide(
          Transport.layer(base.pipe(Transport.httpConfig(Config.Redacted("RPC_URL")))),
        ),
        Effect.provide(FetchHttpClient.layer),
        environment({ RPC_URL: httpUrl }),
        Effect.flip,
      );
      assert(error._tag === "TransportError", error._tag);
      assert.strictEqual(error.reason._tag, "WrongChain");
      assert.include(error.message, "<redacted:RPC_URL>");
      assert.notInclude(error.message, httpUrl);
    }),
  );

  it.effect("runtime.ts: one runtime runs every effect, over one WebSocket", () =>
    Effect.gen(function* () {
      const { wsUrl } = yield* AnvilNode.AnvilNode;
      // the runtime reads its variable from the environment of the process, as in an app
      const { runtime } = yield* programs<{
        readonly runtime: ManagedRuntime.ManagedRuntime<Transport.Transport | Call.Reader, unknown>;
      }>("guides/transports", ["runtime.ts"], chains, {}, (code) =>
        code.replace(`webSocketConfig(Config.Redacted("WS_URL"))`, `webSocket("${wsUrl}")`),
      );
      const height = yield* Eth.blockNumber();
      const read = Effect.promise(() => runtime.runPromise(Call.blockNumber));
      assert.deepStrictEqual([yield* read, yield* read], [height, height]);
      yield* Effect.promise(() => runtime.dispose());
    }),
  );

  it.effect.each([
    { reason: "Unreachable", times: 4 },
    { reason: "Timeout", times: 1 },
  ] as const)("a read that ends in $reason is asked $times times", ({ reason, times }) =>
    Effect.gen(function* () {
      const down = new TransportError.TransportError({
        reason: { _tag: reason },
        message: "The node is away",
      });
      let calls = 0;
      const Away = Transport.layer(
        local.pipe(
          Transport.fromLayer(
            Layer.succeed(Transport.Transport)({
              request: (method) =>
                Effect.suspend(() => {
                  if (method === "eth_blockNumber") calls++;
                  return Effect.fail(down);
                }),
            }),
          ),
        ),
      );
      const reading = yield* Eth.blockNumber().pipe(
        Effect.provide(Away),
        Effect.flip,
        Effect.forkChild,
      );
      // 250 ms, 500 ms and 1 s, each a fifth longer at the most
      yield* TestClock.adjust("2100 millis");
      assert.strictEqual(yield* Fiber.join(reading), down);
      assert.strictEqual(calls, times);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
