/**
 * ENS names, read and changed: a name to an address and back, text records and avatars, through
 * the Universal Resolver, and the calls that write them.
 */
import { Context, Effect, Layer, Option, Result } from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Call from "../call/Call.ts";
import { chainId } from "../internal/chainId.ts";
import { only, servers } from "../internal/http.ts";
import * as Quoted from "../internal/quoted.ts";
import * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import * as Service from "../transport/service.ts";
// What a signature names is named through the public module: a program that exports what a
// lookup gives, and emits its declarations, can then name it too.
import type * as Transport from "../transport/Transport.ts";
import * as Avatar from "./avatar.ts";
import { following } from "../call/ccip/following.ts";
import { EnsError, invalidName } from "./errors.ts";
import * as Lookups from "./lookups.ts";
import { namehash as nodeOf } from "./name.ts";
import { attempt, read } from "./read.ts";
import { type Records, recordsOf, type Resolver, resolverOf, writableBy } from "./records.ts";
import { mainnet } from "./resolver.ts";
import type { Resolving } from "./resolving.ts";

export { EnsError as Error };
export { EACUnauthorizedAccountRoles } from "./records.ts";
export type { Changes, Records, Resolver } from "./records.ts";

type Lookup<A> = Effect.Effect<Option.Option<A>, EnsError | Transport.Error>;

/** A naming system. */
export class Ens extends Context.Service<
  Ens,
  {
    readonly address: (
      name: string,
      options?: { readonly chainId?: number },
    ) => Lookup<Address.Address>;
    /** The address on a chain that is no EVM chain, by its coin type (SLIP-44): its bytes. */
    readonly addressBytes: (name: string, coinType: bigint) => Lookup<Hex.Hex>;
    readonly name: (
      address: Address.Address,
      options?: { readonly chainId?: number },
    ) => Lookup<string>;
    readonly text: (name: string, key: string) => Lookup<string>;
    readonly avatar: (name: string) => Lookup<string>;
    readonly resolver: (name: string) => Lookup<Resolver>;
    readonly canWrite: (
      name: string,
      account: Address.Address,
    ) => Effect.Effect<boolean, EnsError | Transport.Error>;
  }
>()("@ethect/core/Ens") {}

/** An account a person named: its address, and a name that points to it. */
export interface Account {
  readonly address: Address.Address;
  /**
   * The name that was typed, normalised, or the primary name of the address that was. Either way
   * it points to `address`. Absent when an address was typed that has no name.
   */
  readonly name?: string;
}

/**
 * The account a person typed: a name, or an address. For a field that takes either.
 *
 * ```ts
 * const found = yield* Ens.lookup("Vitalik.eth");
 * // Option.some({ address: "0xd8da…6045", name: "vitalik.eth" })
 * ```
 *
 * One lookup is made: the address of a name, or the primary name of an address, checked to point
 * back. `Option.none` is a name with no address. An address is always found, also when its
 * primary name cannot be read because its resolver or its gateway fails: it then has no `name`.
 *
 * What is neither is an `EnsError` `InvalidName`, with a message for the person: a mistyped
 * address, an address with `.eth` after it that leads elsewhere, a name that does not normalise, a
 * word with no dot. Spaces around it are left out.
 * `chainId` asks for the address, or the name, on another EVM chain.
 *
 * ```text
 * service   Ens
 * RPC       eth_call to the Universal Resolver. None for what is neither
 * ```
 */
export const lookup = (
  typed: string,
  options?: { readonly chainId?: number },
): Effect.Effect<Option.Option<Account>, EnsError | Transport.Error, Ens> =>
  Ens.use(
    Effect.fnUntraced(function* (ens) {
      const text = typed.trim();
      const read = Address.makeResult(text);
      if (Result.isSuccess(read)) {
        const address = read.success;
        yield* Lookups.coinTypeOf(options?.chainId ?? 1);
        // the owner of an address chose its resolver and its gateway: theirs to break, not ours
        const primary = Effect.catchTag(
          ens.name(address, options),
          "EnsError",
          () => Effect.succeedNone,
        );
        return Option.some<Account>(
          Option.match(yield* primary, {
            onNone: () => ({ address }),
            onSome: (name) => ({ address, name }),
          }),
        );
      }
      const name = yield* Lookups.normalized(text);
      if (!name.includes(".")) {
        const shown = text === "" ? "An empty text" : Quoted.typed(text, Quoted.LONGEST, "This");
        return yield* Effect.fail(
          invalidName(`${shown} is neither an address nor a name, such as alice.eth`),
        );
      }
      // as it was typed: a refusal repeats it
      return Option.map(yield* ens.address(text, options), (address): Account => ({
        address,
        name,
      }));
    }),
  );

/**
 * The address a name points to. `chainId` asks for its address on another EVM chain (ENSIP-11).
 *
 * `coinType` asks for its address on any other chain, by the number SLIP-44 gives the coin: `0n`
 * for Bitcoin, `501n` for Solana. The answer is the bytes the name holds (ENSIP-9), unchecked.
 *
 * ```ts
 * const account = yield* Ens.address("alice.eth", { chainId: 8453 }); // an Address, on Base
 * const script = yield* Ens.address("alice.eth", { coinType: 0n }); // Hex, on Bitcoin
 * ```
 *
 * A name written with an address, `0xd8da…6045.eth`, is an `InvalidName` unless it leads to that
 * very address: strangers hold such names, and who typed one meant the address.
 *
 * ```text
 * service   Ens
 * RPC       one eth_call to the Universal Resolver, which asks addr(node) or addr(node, coinType)
 * ```
 */
export const address: {
  (
    name: string,
    options: { readonly coinType: bigint; readonly chainId?: never },
  ): Effect.Effect<Option.Option<Hex.Hex>, EnsError | Transport.Error, Ens>;
  // last: where the function is passed as it is, its type is read from here
  (
    name: string,
    options?: { readonly chainId?: number; readonly coinType?: never },
  ): Effect.Effect<Option.Option<Address.Address>, EnsError | Transport.Error, Ens>;
} = (name: string, options?: { readonly chainId?: number; readonly coinType?: bigint }) =>
  // `any`: which of the two answers it is follows from the options, as the signatures say
  Ens.use((ens): Lookup<any> =>
    options?.coinType === undefined
      ? ens.address(name, options)
      : ens.addressBytes(name, options.coinType),
  );

/**
 * The primary name of an address, checked to point back to it. `chainId` asks for its name on
 * another EVM chain. A name written with the address of somebody else is none.
 */
export const name = (
  address: Address.Address,
  options?: { readonly chainId?: number },
): Effect.Effect<Option.Option<string>, EnsError | Transport.Error, Ens> =>
  Ens.use((ens) => ens.name(address, options));

/** A text record of a name. */
export const text = (
  name: string,
  key: string,
): Effect.Effect<Option.Option<string>, EnsError | Transport.Error, Ens> =>
  Ens.use((ens) => ens.text(name, key));

/** The avatar of a name, as a URL an image can be loaded from. */
export const avatar = (
  name: string,
): Effect.Effect<Option.Option<string>, EnsError | Transport.Error, Ens> =>
  Ens.use((ens) => ens.avatar(name));

/**
 * The resolver of a name: the contract that answers for it, and how it takes a record. A name
 * under another can have none of its own: it has its parent's, when that one answers for the
 * names under it. To write, `Ens.records` gives the calls.
 */
export const resolver = (
  name: string,
): Effect.Effect<Option.Option<Resolver>, EnsError | Transport.Error, Ens> =>
  Ens.use((ens) => ens.resolver(name));

/**
 * The calls that write the records of a name, for `Tx.send`. Its resolver is found first, and
 * each call is the one that resolver takes. Nothing is sent by this: a call is data.
 *
 * ```ts
 * const records = yield* Ens.records("alice.eth")
 * yield* Tx.send(records.setText("url", "https://alice.example"))
 * // several, in one transaction
 * yield* Tx.send(records.set({ text: { url: "https://alice.example", "com.github": "alice" } }))
 * ```
 *
 * It fails with an `EnsError` `Resolver` for a name that has no resolver, and for one whose
 * resolver has no function this can write with.
 *
 * ```text
 * service   Ens
 * RPC       eth_call to the Universal Resolver, then to the resolver it finds
 * ```
 */
export const records = (name: string): Effect.Effect<Records, EnsError | Transport.Error, Ens> =>
  Effect.flatMap(resolver(name), (found) => recordsOf(name, found));

/**
 * Whether an account may change the records of a name now: every text record, and its address on
 * Ethereum. For a form, before its button is shown.
 *
 * ```ts
 * const mine = yield* Ens.canWrite("alice.eth", account)
 * ```
 *
 * The calls of `Ens.records` are run as the account, and nothing is sent. `false` when the
 * resolver refuses, and for a name whose records `Ens.records` cannot write. An account of ENSv2
 * that may write some of its records only is `false` too.
 *
 * ```text
 * service   Ens
 * RPC       those of Ens.resolver, then an eth_call to it from the account
 * ```
 */
export const canWrite = (
  name: string,
  account: Address.Address,
): Effect.Effect<boolean, EnsError | Transport.Error, Ens> =>
  Ens.use((ens) => ens.canWrite(name, account));

/**
 * The one spelling of a name (ENSIP-15): `Vitalik.ETH` is `vitalik.eth`. A name made to look
 * like another fails, with the reason. Every lookup here does it by itself: this is for a name
 * to show, to store or to compare.
 *
 * ```text
 * service   none
 * RPC       none
 * ```
 */
export const normalize = (name: string): Effect.Effect<string, EnsError> =>
  Lookups.normalized(name);

/**
 * The node of a name (EIP-137): the 32 bytes the contracts of ENSv1 know it by. The name is
 * normalised first: `Alice.ETH` has the node of `alice.eth`.
 *
 * ```text
 * service   none
 * RPC       none
 * ```
 */
export const namehash = (name: string): Effect.Effect<Hex.Hex, EnsError> =>
  Effect.map(Lookups.normalized(name), nodeOf);

/**
 * ENS through its Universal Resolver, on the chain of the transport it is given.
 *
 * **A lookup also asks the servers a name points to**, with the `HttpClient` in context: a name
 * such as `jesse.base.eth` keeps its records on a server its owner chose, and an avatar can be on
 * another. Each sees the name asked for, the IP address, and what your client adds to every request,
 * such as a key. `hosts` names the only ones to ask.
 *
 * Its reads go through the `Call.Reader` it is built with (`Transport.layer` gives one), at the
 * latest block: the read options piped around a lookup do not reach them.
 *
 * ```text
 * service   needs Transport, HttpClient and Call.Reader; gives Ens
 * RPC       eth_call to the Universal Resolver, through the reader. An NFT avatar: also
 *           eth_chainId, and the token's URI read the same way
 * HTTP      a GET or a POST to the gateway an offchain name is kept on, and a GET of the
 *           metadata of an NFT avatar
 * ```
 */
export const layer = (
  options: {
    readonly resolver?: Address.Address;
    /**
     * Where avatars on IPFS and Arweave are loaded from: `ipfs://` and `ar://`, and an `https`
     * record that names the same content on another host. Default: `https://ipfs.io` and
     * `https://arweave.net`, and an `https` record stays as it is written.
     */
    readonly gateways?: { readonly ipfs?: string; readonly arweave?: string };
    /**
     * The only hosts asked, as `Call.ccipRead` takes them: for the names kept outside the chain,
     * and for the metadata of an NFT avatar, where a redirect is then not followed. Default: any
     * host with a public domain name.
     *
     * They hold for a `Call.ccipRead` below this layer too: it asks a server only when both name it.
     * It follows the lookups first, and one with no answer is then a `TransportError`: give the names
     * a reader without it.
     */
    readonly hosts?: ReadonlyArray<string>;
  } = {},
): Layer.Layer<Ens, never, Transport.Transport | HttpClient.HttpClient | Call.Reader> =>
  Layer.effect(Ens)(
    Effect.gen(function* () {
      // The names have a transport of their own: every read of a lookup is made on it.
      const transport = yield* Service.Transport;
      const onTransport = Effect.provideService(Service.Transport, transport);
      const asked = yield* servers(options.hosts);
      const reader = yield* Call.Reader;
      const reading = read(following(reader, asked));
      const attempting = attempt(reader);
      const onlyHosts = only(options.hosts);
      const resolving: Resolving = {
        resolver: options.resolver ?? mainnet,
        read: (call) => onTransport(onlyHosts(reading(call))),
        attempt: (call, account) => onTransport(onlyHosts(attempting(call, account))),
        chainId: onTransport(chainId),
        servers: asked,
        gateways: options.gateways ?? {},
      };
      return {
        address: Lookups.address(resolving),
        addressBytes: Lookups.addressBytes(resolving),
        name: Lookups.name(resolving),
        text: Lookups.text(resolving),
        avatar: Avatar.avatar(resolving),
        resolver: resolverOf(resolving),
        canWrite: writableBy(resolving),
      };
    }),
  );
