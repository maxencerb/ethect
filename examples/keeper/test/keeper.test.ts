import { createServer } from "node:http";
import { assert, describe, layer } from "@effect/vitest";
import { Effect, Layer, Logger, Redacted, Tracer } from "effect";
import { FetchHttpClient } from "effect/http";
import { type Address, Erc20, Hash, Signer, Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Anvil, Eth } from "@ethect/core/rpc";
import { Addresses } from "@ethect/examples-devnet";
import { createMarket, ether, usd } from "../contracts/deploy.ts";
import { Alerts } from "../src/Alerts.ts";
import {
  ALICE,
  BOB,
  debtOf,
  isGone,
  keep,
  keeping,
  KEEPER,
  LENDER,
  local,
  setUp,
  temporaryFile,
} from "./support.ts";

/** Alice is over the limit once the price falls, Bob is not. */
const liquidatesAliceAlone = Effect.fnUntraced(function* (existing?: Address.Address) {
  const world = yield* createMarket(LENDER, existing);
  yield* world.fund(KEEPER, 10_000);
  yield* world.borrow(ALICE, { ether: 1, dollars: 2_500 });
  yield* world.borrow(BOB, { ether: 1, dollars: 1_000 });
  yield* Effect.gen(function* () {
    yield* world.setPrice(2_800);
    yield* Anvil.mine().pipe(Effect.andThen(debtOf(world, ALICE)), isGone);
  }).pipe(Effect.provide(keeping({ ...world, file: yield* temporaryFile })));

  assert.isAbove(Number(yield* debtOf(world, BOB)), 0);
  const dollars = yield* Erc20(world.params.loanToken).balanceOf(KEEPER);
  const collateral = yield* Erc20(world.params.collateralToken).balanceOf(KEEPER);
  assert.strictEqual(dollars, usd(10_000 - 2_500));
  // what it repaid and the incentive, in ether at the new price
  assert.isAbove(Number(collateral), Number(ether(2_500 / 2_800)));
});

layer(local(), { buildPerTest: true, excludeTestServices: true })("the keeper", (it) => {
  it.effect("liquidates a position when the price falls, and leaves the others", () =>
    liquidatesAliceAlone(),
  );

  it.effect("says that a market does not exist", () =>
    Effect.gen(function* () {
      const world = yield* setUp();
      const market = { ...world.market, id: Hash.keccak256Utf8("no such market") };
      const error = yield* Effect.flip(keep({ market, file: world.file }));
      assert.include(error.message, "There is no market 0x");
    }),
  );

  it.effect("writes no secret: not a URL, not a key", () =>
    Effect.gen(function* () {
      const lines: Array<string> = [];
      const Lines = Logger.layer([Logger.map(Logger.formatJson, (line) => void lines.push(line))]);
      const secret = Redacted.make("http://127.0.0.1:1/marker-of-a-secret");
      const Down = Transport.layer(anvil.pipe(Transport.http(secret))).pipe(
        Layer.provide(FetchHttpClient.layer),
      );
      const spans: Array<Tracer.NativeSpan> = [];
      const failure = yield* Effect.gen(function* () {
        const alerts = yield* Alerts;
        yield* alerts.send("test", "Something needs a look");
        return yield* Eth.blockNumber().pipe(Effect.flip, Effect.provide(Down));
      }).pipe(
        Effect.provide(Alerts.layer(secret).pipe(Layer.provide(FetchHttpClient.layer))),
        Effect.provide(Lines),
        Effect.withTracer(
          Tracer.make({
            span: (options) => {
              const span = new Tracer.NativeSpan(options);
              spans.push(span);
              return span;
            },
          }),
        ),
      );
      const badKey = yield* Effect.flip(
        Layer.build(Signer.privateKey(Redacted.make("0xmarker-of-a-secret"))),
      );
      const written = JSON.stringify([
        lines,
        badKey,
        String(badKey),
        failure,
        failure.message,
        String(failure),
        spans.map(({ name, attributes }) => [name, ...attributes]),
      ]);
      assert.include(written, "Something needs a look");
      assert.include(written, "Alerts.send");
      assert.include(written, "was not posted");
      assert.notInclude(written, "marker");
    }),
  );

  it.effect("posts an alert once, and not again for a while", () =>
    Effect.gen(function* () {
      const bodies: Array<string> = [];
      const server = createServer((request, response) => {
        request.on("data", (data) => bodies.push(String(data)));
        request.on("end", () => response.end("ok"));
      });
      yield* Effect.acquireRelease(
        Effect.callback<void>((resume) => {
          server.listen(0, "127.0.0.1", () => resume(Effect.void));
        }),
        () => Effect.sync(() => server.close()),
      );
      const { port } = server.address() as { port: number };
      yield* Effect.gen(function* () {
        const alerts = yield* Alerts;
        yield* alerts.send("node", "The node fails");
        yield* alerts.send("node", "The node fails");
        yield* alerts.send("budget", "The budget is spent");
      }).pipe(
        Effect.provide(
          Alerts.layer(Redacted.make(`http://127.0.0.1:${port}`)).pipe(
            Layer.provide(FetchHttpClient.layer),
          ),
        ),
      );
      assert.deepStrictEqual(bodies, [
        '{"text":"The node fails"}',
        '{"text":"The budget is spent"}',
      ]);
    }),
  );
});

describe.runIf(process.env["NIGHT"])("at night", () => {
  layer(local(), { buildPerTest: true, excludeTestServices: true })("the keeper", (it) => {
    it.effect("takes all of the collateral when it is worth less than the debt", () =>
      Effect.gen(function* () {
        const world = yield* setUp();
        yield* world.borrow(ALICE, { ether: 1, dollars: 2_500 });
        yield* Effect.gen(function* () {
          yield* world.setPrice(2_000);
          yield* Anvil.mine().pipe(Effect.andThen(debtOf(world, ALICE)), isGone);
        }).pipe(Effect.provide(keeping(world)));
        const collateral = yield* Erc20(world.params.collateralToken).balanceOf(KEEPER);
        assert.strictEqual(collateral, ether(1));
      }),
    );
  });
});

const fork = process.env["MAINNET_RPC_URL"];

describe.skipIf(!fork)("on a fork of mainnet", () => {
  layer(local(fork), {
    excludeTestServices: true,
    timeout: "60 seconds",
  })((it) => {
    it.effect("liquidates on the real contract the same way", () =>
      liquidatesAliceAlone(Addresses.MORPHO),
    );
  });
});
