/**
 * ENS names, read and changed: a name to an address and back, text records and avatars, through
 * the Universal Resolver, and the calls that write them.
 */
import { Context, Effect, Layer, type Option } from "effect";
import * as Call from "../call/Call.ts";
import { chainId } from "../internal/chainId.ts";
import { servers } from "../internal/http.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import * as Service from "../transport/service.ts";
// What a signature names is named through the public module: a program that exports what a
// lookup gives, and emits its declarations, can then name it too.
import type * as Transport from "../transport/Transport.ts";
import * as Avatar from "./avatar.ts";
import { following } from "../call/ccip/following.ts";
import { EnsError } from "./errors.ts";
import * as Lookups from "./lookups.ts";
import { namehash as nodeOf } from "./name.ts";
import { read } from "./read.ts";
import { type Records, recordsOf, type Resolver, resolverOf } from "./records.ts";
import { mainnet } from "./resolver.ts";
import type { Resolving } from "./resolving.ts";

export { EnsError as Error };
export { EACUnauthorizedAccountRoles } from "./records.ts";
export type { Records, Resolver } from "./records.ts";

type Lookup<A> = Effect.Effect<Option.Option<A>, EnsError | Transport.Error>;

/** A naming system. */
export class Ens extends Context.Service<
  Ens,
  {
    readonly address: (
      name: string,
      options?: { readonly chainId?: number },
    ) => Lookup<Address.Address>;
    readonly name: (
      address: Address.Address,
      options?: { readonly chainId?: number },
    ) => Lookup<string>;
    readonly text: (name: string, key: string) => Lookup<string>;
    readonly avatar: (name: string) => Lookup<string>;
    readonly resolver: (name: string) => Lookup<Resolver>;
  }
>()("@ethect/core/Ens") {}

/** The address a name points to. `chainId` asks for its address on another EVM chain (ENSIP-11). */
export const address = (
  name: string,
  options?: { readonly chainId?: number },
): Effect.Effect<Option.Option<Address.Address>, EnsError | Transport.Error, Ens> =>
  Ens.use((ens) => ens.address(name, options));

/**
 * The primary name of an address, checked to point back to it. `chainId` asks for its name on
 * another EVM chain.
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
 * **A lookup also asks the servers a name points to**, with the `fetch` of the platform: a name
 * such as `jesse.base.eth` keeps its records on a server its owner chose, and an avatar can be on
 * another. Each sees the name asked for and the IP address. `hosts` names the only ones to ask.
 *
 * Its reads go through the `Call.Reader` it is built with (`Transport.layer` gives one), at the
 * latest block: the read options piped around a lookup do not reach them.
 *
 * ```text
 * service   needs Transport and Call.Reader; gives Ens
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
     * host with a domain name.
     */
    readonly hosts?: ReadonlyArray<string>;
  } = {},
): Layer.Layer<Ens, never, Transport.Transport | Call.Reader> =>
  Layer.effect(Ens)(
    Effect.gen(function* () {
      // The names have a transport of their own: every read of a lookup is made on it.
      const transport = yield* Service.Transport;
      const onTransport = Effect.provideService(Service.Transport, transport);
      const asked = yield* servers(options.hosts);
      const reading = read(following(yield* Call.Reader, asked));
      const resolving: Resolving = {
        resolver: options.resolver ?? mainnet,
        read: (call) => onTransport(reading(call)),
        chainId: onTransport(chainId),
        servers: asked,
        gateways: options.gateways ?? {},
      };
      return {
        address: Lookups.address(resolving),
        name: Lookups.name(resolving),
        text: Lookups.text(resolving),
        avatar: Avatar.avatar(resolving),
        resolver: resolverOf(resolving),
      };
    }),
  );
