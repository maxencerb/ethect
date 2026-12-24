import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Effect } from "effect";
import { Address } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { TestWallet } from "@ethect/core/testing";

/** What the page is told of a wallet. */
export interface Announced {
  readonly id: string;
  readonly name: string;
  readonly account: string;
  /** Whether it has `wallet_connect`, to connect and sign in with one prompt. */
  readonly signIn: boolean;
}

/**
 * The two wallets of the devnet: one runs several calls as one transaction, and connects and signs
 * in with one prompt. The other has never heard of either. They are made here, in Node, so a reload
 * of the page forgets nothing of them. Each has two accounts, and is on the first.
 */
export const make = Effect.gen(function* () {
  const [alice, bob, carol, dave] = yield* Eth.accounts();
  return {
    batching: yield* TestWallet.make({ accounts: [alice!, carol!], signIn: true }),
    plain: yield* TestWallet.make({ accounts: [bob!, dave!], atomic: "none" }),
  };
});
export type Wallets = Effect.Success<typeof make>;
export type Id = keyof Wallets;

const names: Record<Id, string> = {
  batching: "Batching Wallet",
  plain: "Plain Wallet",
};

const events = ["accountsChanged", "chainChanged", "connect", "disconnect"];

const body = async (request: IncomingMessage) => {
  let text = "";
  for await (const chunk of request) text += chunk;
  return JSON.parse(text) as { readonly method: string; readonly params?: unknown };
};

/**
 * Answers the script of the page, `page.ts`: `GET /` lists the wallets, `POST /<id>` is a request
 * to one, `POST /<id>/next` puts it on its other account, and `GET /events` streams what they emit.
 */
export const handler = (wallets: Wallets) => {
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
      for (const id of ids) {
        const { provider } = wallets[id];
        for (const event of events) {
          const send = (value: unknown) =>
            response.write(`data: ${JSON.stringify({ id, event, value })}\n\n`);
          provider.on(event, send);
          response.on("close", () => provider.removeListener(event, send));
        }
      }
      return;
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
      return { id, name: names[id], account, signIn: id === "batching" };
    });
    json(await Promise.all(announced));
  };
};

/** The wallets on a port of their own, closed with the scope. Gives their URL. */
export const serve = (wallets: Wallets) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const server = createServer((request, response) => void handler(wallets)(request, response));
      await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
      return server;
    }),
    (server) =>
      Effect.sync(() => {
        server.closeAllConnections();
        server.close();
      }),
  ).pipe(Effect.map((server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`));
