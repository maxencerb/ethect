/**
 * The network, as the browser of a test sees it: one server on this machine, which every host
 * name leads to. Nothing a wallet asks leaves the machine, and what it asks its own nodes is
 * answered by the chains of the test. So a wallet that batches on Base alone does it here as it
 * does for its users: for it, this is Base.
 *
 * ```text
 * https://app.example/          the page of the app
 * https://rpc-<id>.example/     the chain of that id, as the app reaches it
 * a node of the wallet          the chain it is a node of, as the wallet reaches it
 * what the wallet's driver serves
 * anything else                 404
 * another port than 80 and 443  no such host
 * ```
 */
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import * as ChildProcess from "effect/process/ChildProcess";

export interface Request {
  readonly host: string;
  readonly path: string;
  readonly method: string;
  readonly body: string;
}

export interface Answer {
  readonly status?: number;
  readonly type?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body: string;
}

/** Asks a chain of the test: its answer as the node gives it, with a `result` or an `error`. */
export type Ask = (
  chainId: number,
  method: string,
  params: ReadonlyArray<unknown>,
) => Promise<{ readonly result?: unknown; readonly error?: unknown }>;

/** What answers a request, or nothing when it is another's. */
export type Route = (
  request: Request,
  ask: Ask,
) => Answer | undefined | Promise<Answer | undefined>;

export const json = (value: unknown): Answer => ({ body: JSON.stringify(value) });

/** One line per request that came in: what a wallet asks, and who answered. */
export type Log = Array<string>;

export const appHost = "app.example";
export const appUrl = `https://${appHost}/`;
export const nodeUrl = (chainId: number) => `https://rpc-${chainId}.example/`;

/** The chain an address is a node of. */
export type NodeOf = (host: string, path: string) => number | undefined;

const appNodeOf = (host: string) => {
  const match = /^rpc-(\d+)\.example$/.exec(host);
  return match === null ? undefined : Number(match[1]);
};

const bodyOf = async (request: IncomingMessage) => {
  const chunks: Array<Buffer> = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString();
};

const methodsOf = (body: string) =>
  [...body.matchAll(/"method":\s*"(\w+)"/g)].map(([, method]) => method).join(" ");

/** The certificate the server answers with. The browser is told to take any. */
export const certificate = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "wallet-tests-" });
  const [key, cert] = [join(directory, "key.pem"), join(directory, "cert.pem")];
  const openssl = ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2"];
  yield* Effect.flatMap(
    ChildProcess.make("openssl", [
      ...openssl,
      "-subj",
      "/CN=example",
      "-keyout",
      key,
      "-out",
      cert,
    ]),
    (made) => made.exitCode,
  );
  return { key: yield* fs.readFileString(key), cert: yield* fs.readFileString(cert) };
});

/**
 * Starts the server. Gives the switches of Chromium that lead every host name to it, and nothing
 * anywhere else: a proxy the machine is set up with would be asked for the names first.
 */
export const serve = (options: {
  readonly certificate: { readonly key: string; readonly cert: string };
  /** The chains of the test: where each listens, by id. */
  readonly chains: ReadonlyMap<number, string>;
  readonly nodeOf: NodeOf;
  readonly routes: ReadonlyArray<Route>;
}) =>
  Effect.gen(function* () {
    const log: Log = [];

    /** Sends a request to a chain as it came. */
    const forward = async (chain: string, body: string): Promise<Answer> => {
      const headers = { "content-type": "application/json" };
      const response = await fetch(chain, { method: "POST", headers, body });
      return { status: response.status, body: await response.text() };
    };

    const ask: Ask = async (chainId, method, params) => {
      const chain = options.chains.get(chainId);
      if (chain === undefined) return { error: { code: -32000, message: `No chain ${chainId}` } };
      const { body } = await forward(
        chain,
        JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      );
      return JSON.parse(body) as Awaited<ReturnType<Ask>>;
    };

    const answer = async (request: Request): Promise<Answer | undefined> => {
      for (const route of options.routes) {
        const answered = await route(request, ask);
        if (answered !== undefined) return answered;
      }
      const chainId = appNodeOf(request.host) ?? options.nodeOf(request.host, request.path);
      const chain = chainId === undefined ? undefined : options.chains.get(chainId);
      if (chain === undefined || request.method !== "POST") return undefined;
      return forward(chain, request.body);
    };

    const listener = async (incoming: IncomingMessage, response: ServerResponse) => {
      const { host = "", origin = "*" } = incoming.headers;
      const cors = {
        "access-control-allow-origin": origin,
        "access-control-allow-credentials": "true",
        "access-control-allow-methods": "*",
        "access-control-allow-headers": incoming.headers["access-control-request-headers"] ?? "*",
      };
      if (incoming.method === "OPTIONS") {
        response.writeHead(204, cors).end();
        return;
      }
      const body = await bodyOf(incoming);
      const request = { host, path: incoming.url ?? "/", method: incoming.method ?? "GET", body };
      const answered = await answer(request).catch(() => undefined);
      const status = answered === undefined ? 404 : (answered.status ?? 200);
      log.push(`${status} ${request.method} ${host}${request.path} ${methodsOf(body)}`);
      const type = answered?.type ?? "application/json";
      const headers = { ...cors, ...answered?.headers, "content-type": type };
      response.writeHead(status, headers).end(answered?.body);
    };

    const listening = (server: Server) =>
      Effect.acquireRelease(
        Effect.callback<number>((resume) => {
          server.on("request", (incoming, response) => void listener(incoming, response));
          server.listen(0, "127.0.0.1", () =>
            resume(Effect.succeed((server.address() as AddressInfo).port)),
          );
        }),
        () =>
          Effect.sync(() => {
            server.closeAllConnections();
            server.close();
          }),
      );
    const secure = yield* listening(createHttpsServer(options.certificate));
    const plain = yield* listening(createHttpServer());
    const rules = `MAP *:443 127.0.0.1:${secure},MAP *:80 127.0.0.1:${plain},MAP * ~NOTFOUND`;
    const switches = [
      `--host-resolver-rules=${rules}`,
      "--no-proxy-server",
      "--ignore-certificate-errors",
    ];
    return { log, switches };
  });
