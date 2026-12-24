import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Context, Effect, Exit, Layer, Scope } from "effect";
import { Address, Hash, type Hex } from "@ethect/core";
import { Anvil } from "@ethect/core/rpc";
import { SafeApp } from "@ethect/core/safe";
import { TestSafe } from "@ethect/core/testing";
import { Addresses, Devnet } from "@ethect/examples-devnet";

interface SafeCall {
  readonly to: string;
  readonly value: string;
  readonly data: Hex.Hex;
}

/** What Safe's service keeps of what an app asked for. */
interface Kept {
  readonly safeTxHash: Hash.Hash;
  readonly calls: ReadonlyArray<SafeCall>;
  readonly origin: string;
  readonly submissionDate: string;
  /** What the owners executed in its place. */
  instead?: "a refusal" | "another transaction";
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
  const safe = yield* TestSafe.make(options);
  yield* Anvil.setBalance(safe.address, 100n * 10n ** 18n);
  yield* Anvil.dealERC20(safe.address, Addresses.USDC, Devnet.DEAL);

  const kept: Array<Kept> = [];
  let opened: { readonly scope: Scope.Closeable; readonly page: SafeApp.SafeApp["Service"] };
  /** What the window of the page asks its user, while it is open. */
  let asked: ReadonlyArray<SafeCall> | undefined;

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
    const calls: ReadonlyArray<SafeCall> = params.txs;
    yield* safe.leaveNext;
    asked = calls;
    const done = Effect.sync(() => {
      if (asked === calls) asked = undefined;
    });
    const data = (yield* Effect.ensuring(ask(method, params), done)) as { safeTxHash: Hash.Hash };
    kept.push({
      ...data,
      calls,
      origin: JSON.stringify({ ...app, note: null }),
      submissionDate: new Date().toISOString(),
    });
    return data;
  });

  /** The owners execute something else in the place of a transaction. */
  const replace = (id: Hash.Hash, instead: NonNullable<Kept["instead"]>) =>
    Effect.andThen(
      safe.reject(id),
      Effect.sync(() => {
        kept.find(({ safeTxHash }) => safeTxHash === id)!.instead = instead;
      }),
    );

  /** `GET /api/v1/safes/<safe>/multisig-transactions/` of Safe's service, the last one first. */
  const transactions = Effect.suspend(() =>
    Effect.forEach(kept.toReversed(), ({ calls, instead, ...rest }) =>
      Effect.map(ask("getTxBySafeTxHash", { safeTxHash: rest.safeTxHash }), (known: any) => {
        const { nonce, confirmations, confirmationsRequired } = known.detailedExecutionInfo;
        const one = {
          ...rest,
          safe: Address.checksum(safe.address),
          nonce,
          ...(calls.length === 1
            ? { ...calls[0]!, dataDecoded: null }
            : {
                to: "0x9641d764fc13c8B624c04430C7356C1C7C8102e2",
                value: "0",
                data: "0x8d80ff0a",
                dataDecoded: {
                  method: "multiSend",
                  parameters: [
                    {
                      name: "transactions",
                      type: "bytes",
                      valueDecoded: calls.map((call) => ({ operation: 0, ...call })),
                    },
                  ],
                },
              }),
          isExecuted: known.txHash !== null,
          isSuccessful: known.txHash === null ? null : known.txStatus === "SUCCESS",
          transactionHash: known.txHash,
          confirmationsRequired,
          confirmations: confirmations.map(({ signer }: any) => ({ owner: signer.value })),
        };
        if (instead === undefined) return [one];
        const other = {
          ...one,
          safeTxHash: Hash.keccak256Utf8(`instead of ${rest.safeTxHash}`),
          to: instead === "a refusal" ? one.safe : Addresses.WETH,
          value: "0",
          data: instead === "a refusal" ? null : "0xd0e30db0",
          dataDecoded: null,
          origin: "{}",
          isExecuted: true,
          isSuccessful: true,
          transactionHash: Hash.keccak256Utf8(`the transaction instead of ${rest.safeTxHash}`),
        };
        return [other, one];
      }),
    ),
  ).pipe(Effect.map((found) => ({ count: kept.length, results: found.flat() })));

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
        return replace(id, "a refusal");
      case "Replace":
        return replace(id, "another transaction");
      default:
        return safe.fail(id);
    }
  };

  return { ...safe, open, answer, replace, transactions, state, click };
});
export type SafeWallet = Effect.Success<ReturnType<typeof make>>;

const html = readFileSync(new URL("page.html", import.meta.url));

const body = async (request: IncomingMessage) => {
  let text = "";
  for await (const chunk of request) text += chunk;
  return JSON.parse(text);
};

/** Answers for the site of each Safe, at `/<name>/`, and for the service, at `/api/v1/safes/…`. */
const handler =
  (safes: Readonly<Record<string, SafeWallet>>) =>
  async (request: IncomingMessage, response: ServerResponse) => {
    response.setHeader("access-control-allow-origin", "*");
    const json = (value: unknown) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(value));
    };
    const { pathname } = new URL(request.url ?? "/", "http://localhost");

    const queue = /\/api\/v1\/safes\/(0x\w+)\/multisig-transactions\/$/.exec(pathname);
    if (queue) {
      const of = Object.values(safes).find(({ address }) => address === queue[1]!.toLowerCase());
      if (of) return json(await Effect.runPromise(of.transactions));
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
          return json({
            success: true,
            data: await Effect.runPromise(safe.answer(method, params)),
          });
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
      const { answer, message } = error as { answer?: string; message: string };
      json({ success: false, error: answer ?? message });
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
