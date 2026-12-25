/**
 * Two tabs of a wallet have one key, and each has its own count of what that key sent. What a person
 * said yes to is paid as often as they said it, and each app hears of its own payment.
 */
import * as Http from "node:http";
import type { AddressInfo } from "node:net";
import { NodeServices } from "@effect/platform-node";
import { assert, layer } from "@effect/vitest";
import { Context, Effect, Layer, Redacted, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import * as Address from "@ethect/core/Address";
import * as Chain from "@ethect/core/Chain";
import * as Signer from "@ethect/core/Signer";
import * as Transport from "@ethect/core/Transport";
import type * as Tx from "@ethect/core/Tx";
import * as AnvilRpc from "@ethect/core/rpc/Anvil";
import * as Eth from "@ethect/core/rpc/Eth";
import { AnvilNode } from "@ethect/core/testing";
import { Wallet } from "../../src/wallet.ts";
import * as Dapp from "../harness/dapp.ts";
import * as Phone from "../harness/phone.ts";

const chainAt = (url: string) =>
  Chain.make({
    id: 31337,
    name: "Anvil",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpc: { http: [url] },
    local: true,
  });

/** The node of a test, and the same one 100 ms away. */
class Nodes extends Context.Service<
  Nodes,
  { readonly near: Chain.Chain; readonly far: Chain.Chain }
>()("test/Nodes") {}

/** Passes on what it is asked, 50 ms later on each way. */
const distant = (url: string) =>
  Effect.acquireRelease(
    Effect.callback<Http.Server>((resume) => {
      const wait = () => new Promise((resolve) => setTimeout(resolve, 50));
      const pass = async (request: Http.IncomingMessage, response: Http.ServerResponse) => {
        const parts: Array<Buffer> = [];
        for await (const part of request) parts.push(part as Buffer);
        await wait();
        const headers = { "content-type": "application/json" };
        const answer = await fetch(url, { method: "POST", headers, body: Buffer.concat(parts) });
        const text = await answer.text();
        await wait();
        response.writeHead(answer.status, headers).end(text);
      };
      const server = Http.createServer((request, response) => void pass(request, response));
      server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
    }),
    (server) => Effect.sync(() => (server.closeAllConnections(), server.close())),
  ).pipe(Effect.map((server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`));

const nodes = (hardfork: string) =>
  Layer.effect(Nodes)(
    Effect.gen(function* () {
      const { httpUrl } = yield* AnvilNode.AnvilNode;
      return { near: chainAt(httpUrl), far: chainAt(yield* distant(httpUrl)) };
    }),
  ).pipe(
    Layer.provide(AnvilNode.layer({ args: ["--hardfork", hardfork, "--no-mining"] })),
    Layer.provide(NodeServices.layer),
  );

/** A wallet in two tabs, an app that asks it for payments, and a shop nobody else pays. */
const opened = Effect.fnUntraced(function* (seed: number, chain: Chain.Chain) {
  const { near } = yield* Nodes;
  const digits = seed.toString(16);
  const key = Redacted.make(`0x${digits.padStart(64, "0")}` as const);
  const [account] = yield* Signer.accounts.pipe(Effect.provide(Signer.privateKey(key)));
  const shop = Address.makeUnsafe(`0x${digits.padStart(40, "1")}`);
  const onNode = Effect.provide(
    Transport.layer(near.pipe(Transport.publicNode)).pipe(Layer.provide(FetchHttpClient.layer)),
  );
  yield* onNode(AnvilRpc.setBalance(account!, 10n ** 20n));
  const { app, relay, store, wallet } = yield* Phone.reached(
    { chains: [chain], accounts: [account!] },
    Dapp.wishing([31337], Wallet.methods),
  );
  /** A tab has its own count of what the key sent, for as long as it is open. */
  const tabOf = (wallet: Wallet.Wallet["Service"]) =>
    Effect.map(
      Layer.build(
        Layer.mergeAll(
          Signer.privateKey(key),
          Layer.fresh(Transport.chains([chain.pipe(Transport.publicNode)])).pipe(
            Layer.provide(FetchHttpClient.layer),
          ),
          Layer.succeed(Wallet.Wallet)(wallet),
        ),
      ),
      (services) => ({ wallet, services }),
    );
  const one = yield* tabOf(wallet);
  const two = yield* tabOf(yield* Phone.open(relay, store));
  let asked = Math.floor(Date.now() / 1000) + 900;
  /** The app asks for a payment, a tab shows what it costs, and gives what a yes there does. */
  const shown = Effect.fnUntraced(function* (
    { services, wallet }: typeof one,
    fields: { readonly [name: string]: string } = {},
  ) {
    const expiry = ++asked; // which request it is
    const answer = yield* app.ask(
      "eth_sendTransaction",
      [{ from: account, to: shop, value: "0x5", ...fields }],
      { chainId: "eip155:31337", expiry },
    );
    const request = yield* Phone.next(
      Stream.filter(wallet.requests, (one) => one.expiresAt.epochMilliseconds === expiry * 1000),
    );
    const estimated = yield* Effect.provide(Wallet.estimate(request), services);
    return {
      ...estimated,
      yes: Effect.andThen(Effect.provide(Wallet.answer(estimated.request), services), answer),
    };
  });
  const paid = onNode(Effect.andThen(AnvilRpc.mine(), Eth.getBalance(shop)));
  return { one, two, shown, paid, onNode };
});

for (const hardfork of ["berlin", "cancun"]) {
  layer(nodes(hardfork), { excludeTestServices: true })(`two tabs on ${hardfork}`, (it) => {
    it.effect("pay three times for three yeses, whoever sets the gas", () =>
      Effect.gen(function* () {
        const { near } = yield* Nodes;
        yield* Effect.forEach([{}, { gas: "0xc350" }], (fields, index) =>
          Effect.gen(function* () {
            const { one, onNode, paid, shown, two } = yield* opened(0x100 + index, near);
            const hashes: Array<unknown> = [];
            for (const tab of [one, two, one]) {
              const { maxFee, yes } = yield* shown(tab, fields);
              const hash = yield* yes;
              hashes.push(hash);
              const sent = yield* onNode(Eth.getTransactionByHash(hash as never));
              const gas = index === 0 ? 21_000n : 50_000n;
              assert.strictEqual(sent?.gas, gas);
              // nothing else is on this chain, and its price is the same at each yes
              const { gasPrice, maxFeePerGas = gasPrice } = sent as Tx.Fields;
              assert.strictEqual(maxFeePerGas, maxFee / gas);
            }
            assert.strictEqual(new Set(hashes).size, 3);
            assert.strictEqual(yield* paid, 15n);
          }),
        );
      }),
    );

    it.effect("pay twice for two yeses to one payment, however close they are", () =>
      Effect.gen(function* () {
        const { far } = yield* Nodes;
        yield* Effect.forEach(
          [0, 100, 200, 500],
          (apart) =>
            Effect.gen(function* () {
              const { one, paid, shown, two } = yield* opened(0x200 + apart, far);
              const first = yield* shown(one);
              const second = yield* shown(two);
              const hashes = yield* Effect.all(
                [first.yes, Effect.delay(second.yes, `${apart} millis`)],
                { concurrency: "unbounded" },
              );
              assert.strictEqual(new Set(hashes).size, 2, `${apart} ms apart`);
              assert.strictEqual(yield* paid, 10n, `${apart} ms apart`);
            }),
          { concurrency: "unbounded" },
        );
      }),
    );
  });
}
