/**
 * What the guides of gas paid for somebody else share: Base, as an anvil with its chain id where a
 * token is at the address of USDC, the server of an app, and a service behind it that sends and pays.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { Effect, Layer, Result } from "effect";
import { base } from "../../src/chains.ts";
import { fromV06 } from "../../src/erc4337/operation/forms.ts";
import { Bundler, EntryPoint, type Paymaster } from "../../src/erc4337.ts";
import { Address, Hex } from "../../src/index.ts";
import { Anvil, Eth, PaymasterRpc } from "../../src/rpc.ts";
import type { V06 } from "../../src/rpc/shapes/bundler/UserOperation.ts";
import { AnvilNode, MockProvider, TestBundler, TestPasskey } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import { setup } from "../erc4337/kit.ts";
import { sponsor } from "../erc4337/sponsor.ts";
import * as Leased from "../harness/leased.ts";
import { programs } from "../harness/page.ts";
import { sendNow } from "../tx/kit.ts";

export const USDC = Address.makeUnsafe("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
/** Who is paid. The pages leave the address to their reader. */
export const SHOP = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const Node = Leased.layer({ args: ["--chain-id", String(base.id)] });
const Base = AnvilNode.http(base).pipe(Layer.provideMerge(Node));
/** An anvil that is Base, a bundler that sends at once, and the passkeys of a person. */
export const World = Layer.merge(TestBundler.layer(), TestPasskey.layer()).pipe(
  Layer.provideMerge(Base),
);

/** Puts what accounts need on the chain, and a token where the pages have USDC. */
export const usdc = Effect.gen(function* () {
  const { token } = yield* setup;
  yield* Anvil.setCode(USDC, yield* Eth.getCode(token));
});

/** Gives somebody USDC, as whoever pays them does. */
export const paid = Effect.fnUntraced(function* (to: Address.Address, amount: bigint) {
  const [from] = yield* Eth.accounts();
  yield* sendNow(from!, { to: USDC, data: Token.mint(to, amount) });
});

/** A service that sends and pays, for entry point 0.6: what answers a request. */
const service = Effect.gen(function* () {
  const { stub, pay } = yield* sponsor({ ...EntryPoint.v06, version: "0.6" });
  const bundler = yield* Bundler.Bundler;
  const joined = ({ paymaster, paymasterData }: Paymaster.Sponsorship) => ({
    paymasterAndData: Hex.concat(paymaster, paymasterData),
  });
  const payer = MockProvider.make([
    MockProvider.handler(PaymasterRpc.getPaymasterStubData, () => Effect.succeed(joined(stub))),
    MockProvider.handler(PaymasterRpc.getPaymasterData, (operation) =>
      Effect.map(
        pay(Result.getOrThrow(fromV06({ ...(operation as V06), signature: "0x" }))),
        joined,
      ),
    ),
  ]);
  return (method: string, params: ReadonlyArray<unknown>) =>
    method.startsWith("pm_")
      ? payer.request({ method, params })
      : Effect.runPromise(bundler.transport.request(method, params));
});

export type Post = (request: Request) => Promise<Response>;

/** What the service was asked. */
export interface Asked {
  readonly method: string;
  readonly params: ReadonlyArray<unknown>;
}

/**
 * A server on this machine, with the route of the app at `/api/gas` and the service at `/service`.
 * The service compresses its answers, as real ones do.
 */
export const served = Effect.gen(function* () {
  const answer = yield* service;
  const asked: Array<Asked> = [];
  const routes: Record<string, Post> = {
    "/service": async (request) => {
      const { id, method, params } = (await request.json()) as Asked & { readonly id: number };
      asked.push({ method, params });
      const said = await answer(method, params).then(
        (result) => ({ result }),
        ({ code, message, data }) => ({ error: { code, message, data } }),
      );
      const body = gzipSync(JSON.stringify({ jsonrpc: "2.0", id, ...said }));
      return new Response(body, { headers: { "content-encoding": "gzip" } });
    },
  };
  const server = createServer((request, response) => {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", async () => {
      const body = Buffer.concat(chunks);
      const headers = new Headers(request.headers as Record<string, string>);
      const given = new Request(`http://localhost${request.url}`, {
        method: "POST",
        headers,
        body,
      });
      const answer = await routes[new URL(given.url).pathname]!(given);
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      response.end(Buffer.from(await answer.arrayBuffer()));
    });
  });
  yield* Effect.acquireRelease(
    Effect.promise(() => new Promise<void>((done) => server.listen(0, "127.0.0.1", done))),
    () =>
      Effect.promise(() => {
        server.closeAllConnections();
        return new Promise((done) => server.close(done));
      }),
  );
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, asked, routes };
});

/** Files of a page, whose `base` is read from the anvil of the test, and what a test changes in them. */
export const edited = <Guide>(
  edit: (code: string) => string,
  page: string,
  ...names: ReadonlyArray<string>
) =>
  Effect.gen(function* () {
    const { httpUrl } = yield* AnvilNode.AnvilNode;
    return yield* programs<Guide>(
      page,
      names,
      `import * as Chain from "../../../src/chain/Chain.ts";
     import { base as real } from "../../../src/chains.ts";
     export const base = Chain.make({ ...real, rpc: { http: [${JSON.stringify(httpUrl)}] } });`,
      {},
      (code) => edit(code.replace(`"0x…"`, `"${SHOP}"`)),
    );
  });

/** The same, as they are. */
export const guide = <Guide>(page: string, ...names: ReadonlyArray<string>) =>
  edited<Guide>((code) => code, page, ...names);

/**
 * The route of `guides/smart-accounts`, on a server that knows its people: `accountOfSession` is a
 * global that the test gives, in place of the cookie of the page.
 */
export const route = <Guide>() =>
  edited<Guide>(
    (code) => code.replace('import { accountOfSession } from "./people";', ""),
    "guides/smart-accounts",
    "gas.ts",
    "policy.ts",
  );
