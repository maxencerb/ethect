import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Deferred, Effect, Fiber, Stream, SubscriptionRef } from "effect";
import { Address } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { TestWallet } from "@ethect/core/testing";

/** What the page is told of a wallet. */
export interface Announced {
  readonly id: string;
  readonly name: string;
  readonly account: string;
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
 */
export const make = Effect.gen(function* () {
  const [alice, bob, carol, dave] = yield* Eth.accounts();
  type Window = Asked & { readonly answer: Deferred.Deferred<boolean> };
  const windows = yield* SubscriptionRef.make<ReadonlyArray<Window>>([]);
  const user = (id: Id) => ({
    approve: Effect.fnUntraced(function* (request: Pick<Asked, "method" | "params">) {
      const answer = yield* Deferred.make<boolean>();
      const window = { key: crypto.randomUUID(), wallet: names[id], ...request, answer };
      yield* SubscriptionRef.update(windows, (open) => [...open, window]);
      const yes = yield* Deferred.await(answer);
      yield* SubscriptionRef.update(windows, (open) => open.filter((each) => each !== window));
      return yes;
    }),
  });
  const wallets = {
    batching: yield* TestWallet.make({
      accounts: [alice!, carol!],
      signIn: true,
      ...user("batching"),
    }),
    plain: yield* TestWallet.make({ accounts: [bob!, dave!], atomic: "none", ...user("plain") }),
  };
  return { wallets, windows };
});
export type Made = Effect.Success<typeof make>;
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
      const { provider, setAccounts } = wallets[moved];
      const written = (await provider.request({ method: "eth_accounts" })) as Array<string>;
      const [first, ...others] = written.map(Address.makeUnsafe);
      return json(await Effect.runPromise(setAccounts([...others, first!])));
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
    const announced = ids.map(async (id): Promise<Announced> => {
      const [account] = (await wallets[id].provider.request({ method: "eth_accounts" })) as [
        string,
      ];
      return { id, name: names[id], account };
    });
    json(await Promise.all(announced));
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
