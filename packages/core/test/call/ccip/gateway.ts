/** A gateway of `Prices` (`contracts/test/Prices.sol`): an HTTP server of this machine. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Effect } from "effect";
import { encodeAbiParameters, keccak256, parseAbiParameters, parseSignature } from "viem";
import { Abi, type Address, type Hex, Tx } from "../../../src/index.ts";
import { TestSigner } from "../../../src/testing.ts";
import { accounts } from "../../crypto/keys.ts";
import * as Compiled from "../../fixtures/contracts/Prices.ts";
import { deploy } from "../../harness/deploy.ts";

export const Prices = Abi.parse([
  "function configure(address signer, string[] urls)",
  "function priceOf(bytes32 id) view returns (uint256)",
  "function priceForMe(bytes32 id) view returns (uint256)",
  "function signer() view returns (address)",
  "error NotSigned(bytes32 id)",
]);

/** An id with a price. */
export const GOLD: Hex.Hex = `0x${"60".repeat(32)}`;
export const SILVER: Hex.Hex = `0x${"5a".repeat(32)}`;

const [owner] = accounts;

/** What the server answers for a price: the price, signed for this contract and this id. */
export const signed = async (
  contract: Address.Address,
  id: Hex.Hex,
  price: bigint,
): Promise<Hex.Hex> => {
  const said = encodeAbiParameters(parseAbiParameters("address, bytes32, uint256"), [
    contract,
    id,
    price,
  ]);
  const { r, s, v } = parseSignature(await owner!.viem.sign({ hash: keccak256(said) }));
  return encodeAbiParameters(parseAbiParameters("uint256, uint8, bytes32, bytes32"), [
    price,
    Number(v),
    r,
    s,
  ]);
};

/** What one request asked, as the server read it. */
export interface Asked {
  readonly method: string;
  readonly url: string;
  readonly body: string;
  readonly headers: IncomingMessage["headers"];
}

export type Answer = (asked: Asked, response: ServerResponse) => void | Promise<void>;

export const json = (response: ServerResponse, body: unknown, status = 200) =>
  void response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));

/** A server that gives what `answer` writes, on a free port, till the test ends. */
export const serve = (answer: Answer) =>
  Effect.gen(function* () {
    const requests: Array<Asked> = [];
    const server = yield* Effect.acquireRelease(
      Effect.promise(
        () =>
          new Promise<ReturnType<typeof createServer>>((resolve) => {
            const made = createServer((request, response) => {
              let body = "";
              request.on("data", (chunk) => (body += chunk));
              request.on("end", () => {
                const { method, url, headers } = request;
                const asked = { method: method!, url: url!, body, headers };
                requests.push(asked);
                void answer(asked, response);
              });
            });
            made.listen(0, "127.0.0.1", () => resolve(made));
          }),
      ),
      (made) =>
        Effect.promise(
          () =>
            new Promise<void>((resolve) => {
              made.close(() => resolve());
              made.closeAllConnections();
            }),
        ),
    );
    const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { host, url: `http://${host}`, requests: requests as ReadonlyArray<Asked> };
  });

/** A gateway that answers the price of the id asked for: 1,000 for gold, 10 for any other. */
export const honest: Answer = async ({ url }, response) => {
  const [, contract, id] = url.split("/") as [string, Address.Address, Hex.Hex];
  json(response, { data: await signed(contract, id, id === GOLD ? 1_000n : 10n) });
};

/** `Prices` on the node, which asks `urls`. */
export const prices = (...urls: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const address = yield* deploy(Compiled);
    yield* Tx.send(Prices(address).configure(owner!.address, urls));
    return { address, contract: Prices(address) };
  }).pipe(Effect.provide(TestSigner.layer()));

/** The template of a GET, as most contracts write it. */
export const get = (url: string) => `${url}/{sender}/{data}`;
