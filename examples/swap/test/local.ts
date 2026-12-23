import { NodeServices } from "@effect/platform-node";
import { Context, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { type Address, Block, Erc20, Signer, Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";
import { AnvilNode, TestWallet } from "@ethect/core/testing";
import { deployAll } from "../dev/chain.ts";
import { parse } from "../src/amounts.ts";
import type { Deployment } from "../src/config.ts";
import { bestQuote } from "../src/quote.ts";
import { leastOf, type Order, type Progress, swap } from "../src/swap.ts";

/** The contracts of the test's chain, and an account nobody else uses for each test. */
export class Local extends Context.Service<
  Local,
  { readonly deployment: Deployment; readonly account: Effect.Effect<Address.Address> }
>()("test/Local") {}

const Node = AnvilNode.layer().pipe(Layer.provide(NodeServices.layer));
/** Every request the app sent to its node. */
export const asked: Array<string> = [];
const watched = Transport.wrap({
  request: (request, next) => {
    asked.push(request.method);
    return next(request);
  },
});
const Http = Layer.unwrap(
  Effect.map(AnvilNode.AnvilNode, (node) =>
    Transport.layer(anvil.pipe(Transport.http(node.httpUrl), watched)),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));

/** One chain for a file: contracts deployed once, and each test with an account of its own. */
export const Chain = Layer.effect(
  Local,
  Effect.gen(function* () {
    const accounts = (yield* Eth.accounts()).slice(0, -1);
    const deployment = yield* deployAll(accounts);
    let next = 0;
    return { deployment, account: Effect.sync(() => accounts[next++]!) };
  }),
).pipe(
  Layer.provideMerge(Layer.provideMerge(Http, Node)),
  Layer.provideMerge(Layer.succeed(Block.Interval, "20 millis")),
);

/** An order as the page makes it: what is typed, the best quote, half a percent of slippage. */
export const order = (from: string, to: string, typed: string, options?: Partial<Order>) =>
  Effect.gen(function* () {
    const { deployment } = yield* Local;
    const token = (symbol: string) => deployment.tokens.find((each) => each.symbol === symbol)!;
    const amount = parse(typed, token(from).decimals)!;
    const quote = yield* bestQuote(deployment, token(from), token(to), amount);
    if (!quote) return yield* Effect.die(`no quote from ${from} to ${to}`);
    return {
      from: token(from),
      to: token(to),
      quote,
      least: leastOf(quote.amountOut, 50),
      seconds: 1200,
      ...options,
    } satisfies Order;
  });

/** Swaps with a wallet, and gives what was received and the steps the page was told of. */
export const swapWith = (wallet: TestWallet.TestWallet, wanted: Order) =>
  Effect.gen(function* () {
    const { deployment } = yield* Local;
    const steps: Array<Progress["step"]> = [];
    const report = ({ step, pending }: Progress) =>
      Effect.sync(() => {
        if (pending || step === "sign") steps.push(step);
      });
    const received = yield* swap(deployment, wanted, report).pipe(
      Effect.provide(Signer.wallet(wallet.provider)),
    );
    return { received, steps };
  });

/** The prompts a wallet showed: requests that ask its user something. */
export const prompts = (wallet: TestWallet.TestWallet) =>
  Effect.map(wallet.requests, (requests) =>
    requests.map(({ method }) => method).filter((method) => /send|sign/i.test(method)),
  );

export const balance = (token: Address.Address, owner: Address.Address) =>
  Erc20(token).balanceOf(owner);
