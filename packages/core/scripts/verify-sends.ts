/**
 * Goes through what a program does to send, on every chain of `@ethect/core/chains` that has a
 * public URL, up to the send itself.
 *
 *   vp run @ethect/core#verify:sends
 *   node packages/core/scripts/verify-sends.ts [the name or the id of a chain, …]
 *
 * Nothing is sent: this file answers `eth_sendRawTransaction` itself, and refuses to pass on
 * anything else that would send or sign. The key is made for the run and holds nothing. What is
 * left is what differs from a node to another: the fees, the nonce, the gas of one call, of two
 * together, of a batch of an account that delegates in it (EIP-7702), and a preview.
 *
 * ```text
 * one       one call                          a transaction, 0x02. On a chain whose blocks have no
 *                                             base fee, 0xf8 here and below: one with a `gasPrice`
 * two       two calls, one by one             0x02, or `RateLimited`: some nodes answer it to
 *                                             `eth_simulateV1` alone, whoever asks
 * batch     the same, as one if it can be     0x04, or 0x02 where no account delegates, or where
 *                                             the node cannot measure one that does
 * atomic    as one or not at all              0x04, or `TxUnsupported`
 * preview   a payment of 30 wei               30 wei less, or `TxUnsupported`. A token beside it
 *                                             where the asset of the chain is one too, as on Stable
 * ```
 *
 * Anything else is a fault. `ETHECT_RPC_<id>` gives another node for a chain, as in
 * `verify-chains.ts`. Only the host of a node is printed: a URL may hold a key.
 */
import { randomBytes } from "node:crypto";
import { Cause, Effect, Exit, Layer, Option, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import type { Chain } from "../src/chain/Chain.ts";
import * as chains from "../src/chains.ts";
import { Address, Delegation, Signer, Transport, Tx } from "../src/index.ts";
import { hostOf, nodesOf } from "./nodes.ts";

const bob = Address.makeUnsafe("0x5b1A0c2d3e4F5061728394a5b6c7d8e9f0a1b2c3".toLowerCase());

/** `getBlockNumber()` of Multicall3, on every chain here: a call that succeeds and does nothing. */
const callOf = ({ contracts }: Chain) => ({
  to: contracts!.multicall3!.address,
  data: "0x42cbb15c" as const,
});

/** `fetch`, with an answer of its own for a send, and the first byte of what was sent kept. */
const held = (sent: Array<string>): typeof fetch =>
  (async (input: string | URL | Request, init?: RequestInit) => {
    const { id, method, params } = (await new Response(init?.body).clone().json()) as {
      readonly id: number;
      readonly method: string;
      readonly params: ReadonlyArray<unknown>;
    };
    if (method === "eth_sendRawTransaction") {
      sent.push(String(params[0]).slice(0, 4));
      const error = { code: -32000, message: "insufficient funds for gas * price + value: held" };
      return Response.json({ jsonrpc: "2.0", id, error });
    }
    if (/send|sign/i.test(method)) throw new Error(`${method} is not passed on`);
    return fetch(input, init);
  }) as typeof fetch;

const pair = (chain: Chain) => [callOf(chain), callOf(chain)] as const;

/** What a program sent, and how it ended. */
const programs = {
  one: (chain: Chain) => Tx.send(callOf(chain)),
  two: (chain: Chain) => Tx.send(pair(chain)),
  batch: (chain: Chain) => Tx.send(pair(chain)),
  atomic: (chain: Chain) => Tx.send(pair(chain), { batch: "atomic" }),
  preview: () =>
    Effect.gen(function* () {
      const from = yield* Signer.address;
      const stateOverride = { [from]: { balance: 100n * 10n ** 18n } };
      const { changes, unread } = yield* Tx.preview(
        { to: bob, value: 30n },
        { from, stateOverride },
      );
      const [ether, ...tokens] = changes;
      return [
        ether?._tag === "Ether" ? `${ether.diff} wei` : "no ether",
        ...tokens.map((change) => ("token" in change ? change.token : change._tag)),
        ...unread.map(({ token }) => `unread: ${token}`),
      ].join(", ");
    }),
};
type Name = keyof typeof programs;

/** What is right for each: the bytes sent first, or how the program ended. */
const right: Readonly<Record<Name, RegExp>> = {
  one: /^0x02$/,
  two: /^0x02$|^RpcError RateLimited/,
  batch: /^0x0[24]$/,
  atomic: /^0x04$|^TxUnsupported Atomic/,
  preview: /^-30 wei(, 0x[0-9a-f]{40})?$|^TxUnsupported Simulation|^RpcError RateLimited/,
};

/** The chains whose blocks have no base fee: they have no EIP-1559. */
const withoutBaseFee: ReadonlySet<number> = new Set([
  chains.aurora.id,
  chains.kava.id,
  chains.rootstock.id,
]);

const isRight = (chain: Chain, name: Name, outcome: string): boolean =>
  outcome === "0xf8" ? withoutBaseFee.has(chain.id) : right[name].test(outcome);

/** What came of a program on a chain: what it would have sent, or its failure. */
const outcomeOf = async (chain: Chain, url: string, name: Name): Promise<string> => {
  const sent: Array<string> = [];
  const key = Signer.privateKey(Redacted.make(`0x${randomBytes(32).toString("hex")}`));
  const signer =
    name === "batch" || name === "atomic"
      ? key.pipe(Delegation.batching(Delegation.simple7702))
      : key;
  const Live = Layer.merge(signer, Transport.layer(chain.pipe(Transport.http(url)))).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, held(sent))),
  );
  const program: Effect.Effect<
    unknown,
    unknown,
    Signer.Signer | Signer.Sender | Transport.Transport
  > = programs[name](chain);
  const exit = await Effect.runPromiseExit(
    program.pipe(Effect.provide(Live), Effect.timeout("40 seconds")),
  );
  if (Exit.isSuccess(exit)) return String(exit.value);
  if (sent.length > 0) return sent[0]!;
  const error = Option.getOrElse(Cause.findErrorOption(exit.cause), () =>
    Cause.squash(exit.cause),
  ) as { readonly _tag?: string; readonly reason?: { readonly _tag?: string }; message?: string };
  return `${error._tag} ${error.reason?._tag ?? ""} ${error.message}`.replaceAll(/\s+/g, " ");
};

const named = process.argv.slice(2).map((name) => name.toLowerCase());
const asked = Object.values(chains).filter(
  ({ id, name, contracts }) =>
    id !== chains.anvil.id &&
    contracts?.multicall3 !== undefined &&
    (named.length === 0 || named.includes(name.toLowerCase()) || named.includes(String(id))),
);
// a name that is no chain would leave nothing to check, and nothing at fault
if (named.length > 0 && asked.length !== new Set(named).size) {
  throw new Error(
    `Asked for ${named.join(", ")}: found ${asked.map(({ name }) => name).join(", ") || "none"}`,
  );
}

/** The programs of a chain one after the other: a public node has little patience. */
const reports = await Promise.all(
  asked.map(async (chain) => {
    const [url] = nodesOf(chain);
    if (url === undefined) return { chain, lines: ["no public URL: nothing to ask"], faults: 0 };
    const lines: Array<string> = [hostOf(url)];
    let faults = 0;
    for (const name of Object.keys(programs) as ReadonlyArray<Name>) {
      const outcome = await outcomeOf(chain, url, name);
      const isAsItShould = isRight(chain, name, outcome);
      if (!isAsItShould) faults++;
      lines.push(`${name.padEnd(9)}${isAsItShould ? "" : "WRONG: "}${outcome.slice(0, 200)}`);
    }
    return { chain, lines, faults };
  }),
);

for (const { chain, lines } of reports) {
  console.log(`${chain.name} (${chain.id})`);
  for (const line of lines) console.log(`  ${line}`);
}

const faults = reports.reduce((sum, report) => sum + report.faults, 0);
if (faults > 0) {
  console.log(`\n${faults} of the programs above did not end as they should.`);
  process.exitCode = 1;
} else console.log("\nEvery program ends as it should, on every chain.");
