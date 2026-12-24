/**
 * Safe's queue service, played in memory at the level of HTTP: its paths, its shapes and its status
 * codes are those of its published API description (0.14.1). It hashes what it is given and
 * recovers who signed by itself, with viem: it takes nothing of this library as true.
 */
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import {
  concat,
  getAddress,
  hashMessage,
  hashTypedData,
  type Hex,
  isAddress,
  isAddressEqual,
  pad,
  recoverAddress,
  size,
  slice,
  zeroAddress,
} from "viem";

/** A request as the service received it. */
export interface Received {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: any;
}

/** A transaction as the service answers it. */
export type Kept = Record<string, any> & {
  readonly safeTxHash: Hex;
  readonly safe: Hex;
  readonly chainId: string;
  readonly nonce: string;
  confirmations: ReadonlyArray<{ readonly owner: Hex; readonly signature: Hex }>;
};

export interface Options {
  /** Answers a request before the service does, by how many came before it. */
  readonly before?: (
    request: Received,
    index: number,
  ) => Response | "nothing" | "never" | undefined;
  /** Changes what the service says of a transaction: a service that lies. */
  readonly says?: (transaction: Kept) => Record<string, unknown>;
  /** How many transactions a page has at most. */
  readonly page?: number;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const refused = (detail: unknown) => json(422, { detail });

/** An integer, or its decimal digits: hex digits are refused, as the service does. */
const integer = (value: unknown): bigint | undefined =>
  Number.isSafeInteger(value) || (typeof value === "string" && /^\d+$/.test(value))
    ? BigInt(value as string)
    : undefined;

const types = {
  SafeTx: [
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "data", type: "bytes" },
    { name: "operation", type: "uint8" },
    { name: "safeTxGas", type: "uint256" },
    { name: "baseGas", type: "uint256" },
    { name: "gasPrice", type: "uint256" },
    { name: "gasToken", type: "address" },
    { name: "refundReceiver", type: "address" },
    { name: "nonce", type: "uint256" },
  ],
} as const;

/** Who signed a hash: the key, or the contract the signature starts with. */
const ownerOf = async (hash: Hex, signature: Hex): Promise<Hex> => {
  const v = Number(slice(signature, 64, 65));
  if (v === 0) return getAddress(slice(signature, 12, 32));
  if (v > 30) {
    const plain = concat([slice(signature, 0, 64), pad(`0x${(v - 4).toString(16)}`, { size: 1 })]);
    return recoverAddress({ hash: hashMessage({ raw: hash }), signature: plain });
  }
  return recoverAddress({ hash, signature });
};

/** A queue service that knows the owners it is told, and the requests it received. */
export const make = (owners: ReadonlyArray<string>, options: Options = {}) => {
  const received: Array<Received> = [];
  const kept = new Map<string, Kept>();
  const known = (address: Hex) => owners.some((owner) => isAddressEqual(owner as Hex, address));
  const said = (transaction: Kept) => options.says?.(transaction) ?? transaction;
  const nullable = (address: unknown) =>
    address === undefined || address === null || address === zeroAddress ? null : address;

  const confirm = async (hash: Hex, signatures: ReadonlyArray<Hex>) => {
    const now = "2026-12-24T09:30:00.000000Z";
    const confirmations = [];
    for (const signature of signatures) {
      const owner = await ownerOf(hash, signature);
      if (!known(owner)) return refused(`Signer ${owner} is not an owner`);
      const contract = size(signature) > 65;
      confirmations.push({
        owner,
        signature,
        signatureType: contract ? "CONTRACT_SIGNATURE" : "EOA",
        created: now,
        modified: now,
      });
    }
    return confirmations;
  };

  const create = async (body: any): Promise<Response> => {
    const counts: Record<string, bigint> = {};
    for (const name of ["nonce", "value", "safeTxGas", "baseGas", "gasPrice", "chainId"]) {
      const count = integer(body[name]);
      if (count === undefined) return refused([{ loc: ["body", name], msg: "not an integer" }]);
      counts[name] = count;
    }
    for (const name of ["safe", "to", "gasToken", "refundReceiver"]) {
      if (!isAddress(body[name])) return refused([{ loc: ["body", name], msg: "not an address" }]);
    }
    const long = Object.entries({ notes: 200, originName: 100, originUrl: 200 }).find(
      ([name, most]) => (body[name]?.length ?? 0) > most,
    );
    if (long) return refused([{ loc: ["body", long[0]], msg: `at most ${long[1]} characters` }]);
    const { data, operation, safe, signatures, to } = body;
    const safeTxHash = hashTypedData({
      domain: { chainId: Number(counts["chainId"]), verifyingContract: safe },
      types,
      primaryType: "SafeTx",
      message: { ...body, ...counts } as never,
    });
    if (kept.has(safeTxHash)) return json(409, { detail: `${safeTxHash} already exists` });
    const confirmations = await confirm(safeTxHash, signatures);
    if (confirmations instanceof Response) return confirmations;
    const transaction: Kept = {
      safeTxHash,
      chainId: String(counts["chainId"]),
      safe,
      nonce: String(counts["nonce"]),
      proposer: confirmations[0]!.owner,
      proposedVia: "OWNER",
      proposedBy: null,
      to: nullable(to) as string,
      value: String(counts["value"]),
      data: data === "0x" ? null : data,
      operation,
      safeTxGas: String(counts["safeTxGas"]),
      baseGas: String(counts["baseGas"]),
      gasPrice: String(counts["gasPrice"]),
      gasToken: nullable(body.gasToken),
      refundReceiver: nullable(body.refundReceiver),
      failed: null,
      notes: body.notes ?? null,
      originName: body.originName ?? null,
      originUrl: body.originUrl ?? null,
      txHash: null,
      confirmations,
      created: "2026-12-24T09:30:00.000000Z",
      modified: "2026-12-24T09:30:00.000000Z",
    };
    kept.set(safeTxHash, transaction);
    return json(201, said(transaction));
  };

  const answer = async ({ body, method, path }: Received): Promise<Response> => {
    const { pathname, searchParams } = new URL(path, "http://service");
    const [, hash, more] =
      /\/api\/v1\/multisig-transactions(?:\/(0x[0-9a-f]{64}))?(\/\w+)?$/.exec(pathname) ?? [];
    if (method === "POST" && hash === undefined && more === undefined) return create(body);
    if (method === "GET" && more === "/queue") {
      const [safe, chainId] = searchParams.get("safes")!.split(":") as [string, string];
      const offset = Number(searchParams.get("offset") ?? 0);
      const limit = Math.min(Number(searchParams.get("limit") ?? 100), options.page ?? 100);
      const all = [...kept.values()]
        .filter((one) => one.safe === safe && one.chainId === chainId)
        .toSorted((a, b) => Number(BigInt(a.nonce) - BigInt(b.nonce)));
      const results = all.slice(offset, offset + limit);
      const next =
        offset + limit < all.length ? `http://service/next?offset=${offset + limit}` : null;
      return json(200, { count: all.length, next, previous: null, results: results.map(said) });
    }
    const transaction = hash === undefined ? undefined : kept.get(hash);
    if (transaction === undefined) return json(404, { detail: "Transaction not found" });
    if (method === "GET") return json(200, said(transaction));
    const added = await confirm(transaction.safeTxHash, body.signatures);
    if (added instanceof Response) return added;
    const signed = transaction.confirmations.map(({ owner }) => owner);
    if (added.some(({ owner }) => signed.includes(owner))) {
      return json(409, { detail: "An owner already confirmed the transaction" });
    }
    transaction.confirmations = [...transaction.confirmations, ...added];
    return json(201, added);
  };

  const layer = Layer.succeed(HttpClient.HttpClient)(
    HttpClient.make((request, url) => {
      const { body, headers, method } = request;
      const sent = "body" in body ? new TextDecoder().decode(body.body as Uint8Array) : undefined;
      const one: Received = {
        method,
        path: `${url.origin}${url.pathname}${url.search}`,
        headers,
        body: sent === undefined ? undefined : JSON.parse(sent),
      };
      const index = received.push(one) - 1;
      const scripted = options.before?.(one, index);
      const failure = new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({ request, cause: new Error("No answer") }),
      });
      if (scripted === "nothing") return Effect.fail(failure);
      if (scripted === "never") return Effect.never;
      return Effect.map(
        scripted === undefined ? Effect.promise(() => answer(one)) : Effect.succeed(scripted),
        (response) => HttpClientResponse.fromWeb(request, response),
      );
    }),
  );
  return { received, kept, layer };
};
