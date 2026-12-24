import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Context, DateTime, Effect, Exit, Layer, Option, Scope } from "effect";
import { Address, type Hash, type Hex } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Anvil } from "@ethect/core/rpc";
import { SafeApp, SafeQueue } from "@ethect/core/safe";
import { TestSafe } from "@ethect/core/testing";
import { Addresses, Devnet } from "@ethect/examples-devnet";

interface SafeCall {
  readonly to: string;
  readonly value: string;
  readonly data: Hex.Hex;
}

export interface Options extends TestSafe.Options {
  /** The app in the frame, as Safe{Wallet} names it beside what the app asks for. */
  readonly app: { readonly name: string; readonly url: string };
}

/**
 * Safe{Wallet} for development and tests: what the page around the app does, over `TestSafe`, and
 * what Safe's service keeps. `TestSafe` runs here, in Node. `page.html` speaks to it over HTTP.
 */
export const make = Effect.fnUntraced(function* ({ app, ...options }: Options) {
  const safe = yield* TestSafe.make({ ...options, app });
  yield* Anvil.setBalance(safe.address, 100n * 10n ** 18n);
  yield* Anvil.dealERC20(safe.address, Addresses.USDC, Devnet.DEAL);

  let opened: { readonly scope: Scope.Closeable; readonly page: SafeApp.SafeApp["Service"] };
  /** What the window of the page asks its user, while it is open. */
  let asked: ReadonlyArray<SafeCall> | undefined;

  /** Whether the user puts the next transaction in a batch of Safe: the app hears nothing of it. */
  let batches = false;

  /** The page is loaded, or loaded again: no window is open then. */
  const open = Effect.gen(function* () {
    if (opened) yield* Scope.close(opened.scope, Exit.void);
    const scope = yield* Scope.make();
    const context = yield* Layer.buildWithScope(safe.layer, scope);
    opened = { scope, page: Context.get(context, SafeApp.SafeApp) };
    asked = undefined;
  });
  yield* open;
  yield* Effect.addFinalizer(() => Scope.close(opened.scope, Exit.void));

  const ask = (method: string, params?: unknown) =>
    Effect.suspend(() => opened.page.request(method, params, { timeout: "Infinity" }));

  /** What the frame asks. A transaction opens the window, and is answered when its user is done. */
  const answer = Effect.fnUntraced(function* (method: string, params: any) {
    if (method !== "sendTransactions") return yield* ask(method, params);
    if (batches) {
      batches = false;
      yield* safe.batchNext;
      return yield* ask(method, params);
    }
    const calls: ReadonlyArray<SafeCall> = params.txs;
    yield* safe.leaveNext;
    asked = calls;
    const done = Effect.sync(() => {
      if (asked === calls) asked = undefined;
    });
    return yield* Effect.ensuring(ask(method, params), done);
  });

  /** What the page shows its user. */
  const state = Effect.map(safe.waiting, (waiting) => ({
    app,
    address: Address.checksum(safe.address),
    asked,
    waiting,
  }));

  /** What its user clicks on. */
  const click = (button: string, id: Hash.Hash, owner: Address.Address) => {
    switch (button) {
      case "Sign":
        return safe.sign;
      case "Close":
        return safe.close;
      case "Confirm":
        return safe.confirm(id, owner);
      case "Execute":
        return safe.execute(id);
      case "Refuse":
        return safe.reject(id);
      default:
        return safe.fail(id);
    }
  };

  const batchNext = Effect.sync(() => {
    batches = true;
  });
  return { ...safe, batchNext, open, answer, state, click };
});
export type SafeWallet = Effect.Success<ReturnType<typeof make>>;

const html = readFileSync(new URL("page.html", import.meta.url));

const body = async (request: IncomingMessage) => {
  let text = "";
  for await (const chunk of request) text += chunk;
  return JSON.parse(text);
};

/** A transaction as Safe's service writes it. */
const written = ({
  confirmations,
  fields,
  origin,
  proposedAt,
  proposedBy,
  ...rest
}: SafeQueue.Entry) => ({
  ...rest,
  ...fields,
  operation: fields.operation === "call" ? 0 : 1,
  proposer: proposedBy,
  created: proposedAt && DateTime.formatIso(proposedAt),
  originName: origin?.name,
  originUrl: origin?.url,
  confirmations: confirmations.map(({ owner, signature }) => ({ owner, signature })),
});

/** What Safe's service has of a Safe, at `/api/v1/multisig-transactions/`: its queue, or one transaction. */
const kept = ({ address, queue }: SafeWallet, { pathname, searchParams }: URL) =>
  Effect.gen(function* () {
    const { get, waiting } = yield* SafeQueue.SafeQueue;
    const of = { safe: address, chainId: anvil.id };
    const safes = searchParams.get("safes");
    if (safes === null) {
      const safeTxHash = pathname.split("/").at(-1) as Hash.Hash;
      return written(yield* get({ ...of, safeTxHash }));
    }
    if (safes.toLowerCase() !== `${address}:${anvil.id}`) return yield* Effect.fail("another Safe");
    return { next: null, results: (yield* waiting(of)).map(written) };
  }).pipe(Effect.provide(queue), Effect.option);

/** Answers for the site of each Safe, at `/<name>/`, and for Safe's service, at `/api/v1/…`. */
const handler =
  (safes: Readonly<Record<string, SafeWallet>>) =>
  async (request: IncomingMessage, response: ServerResponse) => {
    response.setHeader("access-control-allow-origin", "*");
    const json = (value: unknown) => {
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify(value, (_, each) => (typeof each === "bigint" ? String(each) : each)),
      );
    };
    const url = new URL(request.url ?? "/", "http://localhost");
    const { pathname } = url;

    if (pathname.startsWith("/api/v1/multisig-transactions/")) {
      for (const safe of Object.values(safes)) {
        const found = await Effect.runPromise(kept(safe, url));
        if (Option.isSome(found)) return json(found.value);
      }
      response.statusCode = 404;
      return json({ detail: "Not found." });
    }
    const [, name = "", what] = pathname.split("/");
    const safe = safes[name];
    if (!safe) {
      response.statusCode = 404;
      return response.end();
    }
    try {
      switch (what) {
        case "open":
          return json(await Effect.runPromise(safe.open));
        case "state":
          return json(await Effect.runPromise(safe.state));
        case "ask": {
          const { method, params } = await body(request);
          const answered = safe.answer(method, params).pipe(
            Effect.map((data) => ({ success: true, data })),
            Effect.catchReason("SafeAppError", "Refused", ({ answer }, { message }) =>
              Effect.succeed({ success: false, error: answer ?? message }),
            ),
          );
          return json(await Effect.runPromise(answered));
        }
        case "click": {
          const { button, id, owner } = await body(request);
          return json((await Effect.runPromise(safe.click(button, id, owner))) ?? null);
        }
        default:
          response.setHeader("content-type", "text/html");
          return response.end(html);
      }
    } catch (error) {
      json({ success: false, error: (error as Error).message });
    }
  };

/** Serves the Safes on a port of their own, closed with the scope. Gives their URL. */
export const serve = (safes: Readonly<Record<string, SafeWallet>>, port = 0) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const answer = handler(safes);
      const server = createServer((request, response) => void answer(request, response));
      await new Promise<void>((listening) => server.listen(port, "127.0.0.1", listening));
      return server;
    }),
    (server) =>
      Effect.sync(() => {
        server.closeAllConnections();
        server.close();
      }),
  ).pipe(Effect.map((server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`));
