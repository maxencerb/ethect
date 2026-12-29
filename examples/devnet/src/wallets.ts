import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { NodeServices } from "@effect/platform-node";
import { Deferred, Effect, Fiber, Layer, type Scope, Stream, SubscriptionRef } from "effect";
import { FetchHttpClient } from "effect/http";
import { Chain, Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { AnvilNode, TestSigner, TestWallet } from "@ethect/core/testing";
import * as Local from "./local.ts";

/** What the page is told of a wallet. */
export interface Announced {
  readonly id: string;
  readonly name: string;
}

/** What a wallet asks its user, until they answer. */
export interface Asked {
  readonly key: string;
  readonly wallet: string;
  readonly method: string;
  readonly params?: unknown;
}

/**
 * The two wallets of the devnet: one runs several calls as one transaction, and connects and signs
 * in with one prompt. The other has never heard of either. They are made here, in Node, so a reload
 * of the page forgets nothing of them. Each has two accounts, and is on the first. `windows` are
 * those a person has not answered, the oldest first.
 *
 * `create` makes each: `TestWallet.make` over the one chain of the devnet, or a function that adds
 * the chains it is on.
 */
export const makeWith = Effect.fnUntraced(function* <R>(
  create: (
    options: TestWallet.Options,
    id: Id,
  ) => Effect.Effect<TestWallet.TestWallet, never, R | Scope.Scope>,
) {
  const [alice, bob, carol, dave] = TestSigner.accounts;
  type Window = Asked & { readonly answer: Deferred.Deferred<boolean> };
  const windows = yield* SubscriptionRef.make<ReadonlyArray<Window>>([]);
  const user = (id: Id) => ({
    permitted: false, // the page is given no account until its user connects
    approve: Effect.fnUntraced(function* (request: Pick<Asked, "method" | "params">) {
      const answer = yield* Deferred.make<boolean>();
      const window = { key: crypto.randomUUID(), wallet: names[id], ...request, answer };
      yield* SubscriptionRef.update(windows, (open) => [...open, window]);
      // It closes when the user answers, and when the page moves the wallet to another chain.
      return yield* Effect.ensuring(
        Deferred.await(answer),
        SubscriptionRef.update(windows, (open) => open.filter((each) => each !== window)),
      );
    }),
  });
  const wallets = {
    batching: yield* create(
      { accounts: [alice, carol], signIn: true, ...user("batching") },
      "batching",
    ),
    plain: yield* create({ accounts: [bob, dave], atomic: "none", ...user("plain") }, "plain"),
  };
  return { wallets, windows };
});

export interface Options {
  /** The id of a second chain, with nothing on it: the wallets go from one to the other. */
  readonly beside?: number | undefined;
}

/** The same, on the chain of the devnet, and on the one beside it: `besideUrl` is its node. */
export const make = Effect.fnUntraced(function* ({ beside }: Options = {}) {
  if (beside === undefined) return yield* makeWith(TestWallet.make);
  const chain = Chain.make({ ...anvil, id: beside });
  const { httpUrl } = yield* AnvilNode.AnvilNode;
  const { httpUrl: besideUrl } = yield* Local.start(chain).pipe(Effect.provide(NodeServices.layer));
  // The wallets ask these nodes for as long as the scope is open.
  const nodes = yield* Transport.chains([
    anvil.pipe(Transport.http(httpUrl)),
    chain.pipe(Transport.http(besideUrl)),
  ]).pipe(Layer.provide(FetchHttpClient.layer), Layer.build);
  const made = yield* makeWith((options) =>
    TestWallet.onChains({ ...options, chains: [anvil.id, beside] }),
  ).pipe(Effect.provideContext(nodes));
  return { ...made, besideUrl };
});
export type Made = Effect.Success<ReturnType<typeof makeWith>> & { readonly besideUrl?: string };
export type Wallets = Made["wallets"];

const names = { batching: "Batching Wallet", plain: "Plain Wallet" };
type Id = keyof typeof names;

const events = ["accountsChanged", "chainChanged", "connect", "disconnect"];

const body = async (request: IncomingMessage) => {
  let text = "";
  for await (const chunk of request) text += chunk;
  return JSON.parse(text);
};

/**
 * Answers the script of the page, `page.ts`: `GET /` lists the wallets, `POST /<id>` is a request
 * to one, `POST /<id>/next` puts it on its other account, `POST /answer` is what the person clicked,
 * and `GET /events` streams what the wallets emit, and the window they show: the first that is open.
 */
export const handler = ({ wallets, windows }: Made) => {
  const ids = Object.keys(wallets) as Array<Id>;
  return async (request: IncomingMessage, response: ServerResponse) => {
    const json = (value: unknown) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(value));
    };
    // The page of a test is on another port.
    response.setHeader("access-control-allow-origin", "*");
    const path = new URL(request.url ?? "/", "http://localhost").pathname.slice(1);

    if (path === "events") {
      response.setHeader("content-type", "text/event-stream");
      response.flushHeaders();
      const write = (data: unknown) => response.write(`data: ${JSON.stringify(data)}\n\n`);
      for (const id of ids) {
        const { provider } = wallets[id];
        for (const event of events) {
          const send = (value: unknown) => write({ id, event, value });
          provider.on(event, send);
          response.on("close", () => provider.removeListener(event, send));
        }
      }
      const showing = Effect.runFork(
        Stream.runForEach(SubscriptionRef.changes(windows), ([first]) =>
          Effect.sync(() => write({ asked: first && { ...first, answer: undefined } })),
        ),
      );
      response.on("close", () => void Effect.runFork(Fiber.interrupt(showing)));
      return;
    }
    if (path === "answer") {
      const { key, yes } = await body(request);
      const window = SubscriptionRef.getUnsafe(windows).find((each) => each.key === key);
      if (window) await Effect.runPromise(Deferred.succeed(window.answer, yes));
      return json(true);
    }
    const moved = ids.find((id) => `${id}/next` === path);
    if (moved !== undefined && request.method === "POST") {
      const { memory, setAccounts } = wallets[moved];
      const turn = Effect.flatMap(memory, ({ accounts: [first, ...others] }) =>
        setAccounts([...others, first!]),
      );
      return json(await Effect.runPromise(turn));
    }
    const id = ids.find((id) => id === path);
    if (id !== undefined && request.method === "POST") {
      try {
        return json({ result: await wallets[id].provider.request(await body(request)) });
      } catch (error) {
        const { code, message, data } = error as { code: number; message: string; data?: unknown };
        return json({ error: { code, message, data } });
      }
    }
    json(ids.map((id): Announced => ({ id, name: names[id] })));
  };
};

/** The wallets on a port of their own, closed with the scope. Gives their URL. */
export const serve = (made: Made) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const server = createServer((request, response) => void handler(made)(request, response));
      await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
      return server;
    }),
    (server) =>
      Effect.sync(() => {
        server.closeAllConnections();
        server.close();
      }),
  ).pipe(Effect.map((server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`));
