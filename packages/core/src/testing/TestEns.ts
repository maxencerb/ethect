/**
 * ENS for tests: the names a test writes, and no other. No node and no server is asked, and every
 * lookup of `Ens` answers as it does on Ethereum: a name is normalised, and one that is no name is
 * refused.
 */
import { Effect, Layer } from "effect";
import { unknown } from "../contract/internal/revert.ts";
import * as Fn from "../contract/Fn.ts";
import { isToken } from "../ens/avatar.ts";
import { Ens } from "../ens/Ens.ts";
import { EnsError, invalidName, resolver as refused } from "../ens/errors.ts";
import { coin, coinTypeOf, ETH, normalized } from "../ens/lookups.ts";
import { dnsEncoded, namehash } from "../ens/name.ts";
import * as Universal from "../ens/resolver.ts";
import { RESOLVING } from "../ens/resolving.ts";
import type { Servers } from "../internal/http.ts";
import { typed } from "../internal/quoted.ts";
import * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";

/** What a name says in a test. What is left out, it does not say. */
export interface Entry {
  /** Its address on Ethereum. It is also the primary name of that address, for `Ens.name`. */
  readonly address?: Address.Address;
  /** Its addresses on other EVM chains, by the id of the chain: `{ 8453: ALICE }`. */
  readonly chainId?: { readonly [chainId: number]: Address.Address };
  /** Its addresses on chains that are no EVM chain, by their coin type: `{ 0: "0x0014…" }`. */
  readonly coinType?: { readonly [coinType: number]: Hex.Hex };
  /** Its text records, by key. The picture `Ens.avatar` gives is the one at `avatar`. */
  readonly text?: { readonly [key: string]: string };
  /** The account that may change it, for `Ens.canWrite`. Default: nobody may. */
  readonly manager?: Address.Address;
}

/** A name of the table, as it is asked for. */
interface Known {
  readonly name: string;
  readonly dns: Hex.Hex;
  /** Where its records are written: a contract of its own, so that a call to it says the name. */
  readonly resolver: Address.Address;
  /** What a lookup of it fails with, when the test says so. */
  readonly failure: EnsError | undefined;
  readonly address: Address.Address | undefined;
  readonly manager: Address.Address | undefined;
  /** By coin type, that of Ethereum included. */
  readonly addresses: ReadonlyMap<bigint, Hex.Hex>;
  readonly text: ReadonlyMap<string, string>;
}

/** Never asked: an avatar that would need a server is refused with the table. */
const nobody = () => () => Effect.die("TestEns asks no server");
const NO_SERVERS: Servers = {
  ask: nobody,
  following: nobody,
  inPlace: (work) => work,
  hosts: [],
};

/** The addresses of a name, by coin type. */
const addressesOf = Effect.fnUntraced(function* (entry: Entry) {
  const addresses = new Map<bigint, Hex.Hex>();
  if (entry.address !== undefined) addresses.set(BigInt(ETH), entry.address);
  for (const [chainId, address] of Object.entries(entry.chainId ?? {})) {
    const coinType = yield* coinTypeOf(Number(chainId));
    if (coinType === BigInt(ETH))
      return yield* Effect.fail(refused("chain 1 is Ethereum: write its address at `address`"));
    addresses.set(coinType, address);
  }
  for (const [coinType, address] of Object.entries(entry.coinType ?? {})) {
    if (!/^\d+$/.test(coinType))
      return yield* Effect.fail(refused(`${typed(coinType)} is not a coin type`));
    addresses.set(yield* coin(BigInt(coinType)), address);
  }
  return addresses;
});

const knownOf = Effect.fnUntraced(function* (
  written: string,
  entry: Entry | EnsError,
): Effect.fn.Return<Known, EnsError> {
  const name = yield* normalized(written);
  const failure = entry instanceof EnsError ? entry : undefined;
  const given: Entry = entry instanceof EnsError ? {} : entry;
  const { address, manager, text = {} } = given;
  if (text["avatar"] !== undefined && isToken(text["avatar"]))
    return yield* Effect.fail(
      refused(
        "its avatar is an NFT, whose picture a contract and a server say. Write the https URL of the picture at `text.avatar`",
      ),
    );
  return {
    name,
    dns: dnsEncoded(name),
    resolver: Address.makeUnsafe(namehash(name).slice(0, 42)),
    failure,
    address,
    manager,
    addresses: yield* addressesOf(given),
    text: new Map(Object.entries(text)),
  };
});

/**
 * `Ens`, with the names of a table. A name that is not in it has no address and no record, and
 * nobody may write it. An `Ens.Error` in place of an entry is what every lookup of that name fails
 * with.
 *
 * ```ts
 * const Names = TestEns.layer({
 *   "alice.eth": { address: ALICE, text: { url: "https://alice.example" } },
 *   "slow.eth": new Ens.Error({ reason: { _tag: "Gateway" }, message: "No answer" }),
 * })
 * ```
 *
 * The table does not change: `Ens.records` gives the calls that write a record, and a test looks at
 * what was sent. What cannot be in it fails when the layer is built, with an `Ens.Error` that says
 * at which name: one that is no name, one that is there twice, a chain id or a coin type that is
 * none, an avatar that is an NFT.
 *
 * ```text
 * service   gives Ens
 * RPC       none
 * ```
 */
export const layer = (names: {
  readonly [name: string]: Entry | EnsError;
}): Layer.Layer<Ens, EnsError> =>
  Layer.effect(Ens)(
    Effect.gen(function* () {
      const table: Array<Known> = [];
      for (const [written, entry] of Object.entries(names)) {
        const known = yield* knownOf(written, entry).pipe(
          Effect.filterOrFail(
            ({ name }) => !table.some((other) => other.name === name),
            ({ name }) => invalidName(`${name} is in the table twice`),
          ),
          Effect.mapError(
            ({ reason, message }) =>
              new EnsError({
                reason,
                // one that is longer can be a private key
                message: `The table of TestEns.layer, at ${typed(written, 63)}: ${message}`,
              }),
          ),
        );
        table.push(known);
      }

      /** What the resolver of a name returns. */
      const record = Effect.fnUntraced(function* (
        { address, addresses, text }: Known,
        data: Hex.Hex,
      ) {
        const functions = [Universal.addr, Universal.addrOf, Universal.text];
        const { name, args } = yield* Fn.decodeCall(functions, data);
        if (name === "text") return yield* Fn.encodeOutput(Universal.text, text.get(args[1]) ?? "");
        const coinType = args[1];
        return coinType === undefined
          ? yield* Fn.encodeOutput(Universal.addr, address ?? Address.zero)
          : yield* Fn.encodeOutput(Universal.addrOf, addresses.get(coinType) ?? "0x");
      });

      const find = (dns: Hex.Hex) => {
        const known = table.find((other) => other.dns === dns);
        return known?.failure ? Effect.fail(known.failure) : Effect.succeed(known);
      };

      /** What the Universal Resolver returns, and the resolver of a name. */
      const answer = Effect.fnUntraced(function* (data: Hex.Hex) {
        const { name, args } = yield* Fn.decodeCall(
          [
            Universal.resolve,
            Universal.reverse,
            Universal.findResolver,
            Universal.supportsInterface,
            Universal.multicall,
          ],
          data,
        );
        switch (name) {
          case "resolveWithGateways": {
            const known = yield* find(args[0]);
            const result = known === undefined ? "0x" : yield* record(known, args[1]);
            return yield* Fn.encodeOutput(Universal.resolve, { result, resolver: Address.zero });
          }
          case "reverseWithGateways": {
            const [address, coinType] = args;
            const primary = table.find(({ addresses }) => addresses.get(coinType) === address);
            return yield* Fn.encodeOutput(Universal.reverse, {
              name: primary?.name ?? "",
              resolver: Address.zero,
              reverseResolver: Address.zero,
            });
          }
          case "findResolver": {
            const known = yield* find(args[0]);
            const resolver = known?.resolver ?? Address.zero;
            return yield* Fn.encodeOutput(Universal.findResolver, {
              resolver,
              node: Hash.zero,
              offset: 0n,
            });
          }
          case "supportsInterface":
            return yield* Fn.encodeOutput(
              Universal.supportsInterface,
              args[0] === Universal.TEXT_BY_NODE,
            );
          case "multicall":
            return yield* Fn.encodeOutput(Universal.multicall, []);
        }
      });

      return {
        [RESOLVING]: {
          resolver: Universal.mainnet,
          read: (call) =>
            // no relay: the resolver of a name is its own
            call.data.fn.name === Universal.getResolver.name
              ? Effect.fail(unknown("0x"))
              : Fn.encodeCall(call.data).pipe(
                  Effect.flatMap(answer),
                  Effect.flatMap((output) => Fn.decodeOutput(call.data.fn, output)),
                ),
          // what `Ens.canWrite` runs, as the account
          attempt: (call, account) =>
            table.some(({ resolver, manager }) => resolver === call.to && manager === account)
              ? Effect.flatMap(Fn.encodeOutput(Universal.multicall, []), (output) =>
                  Fn.decodeOutput(call.data.fn, output),
                )
              : Effect.fail(unknown("0x")),
          chainId: Effect.succeed(1),
          servers: NO_SERVERS,
          gateways: {},
        },
      };
    }),
  );
