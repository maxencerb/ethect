/**
 * ENS names: a name to an address and back, text records and avatars, through
 * the Universal Resolver.
 */
import { Context, Data, type Effect, type Layer, type Option } from "effect";
import type { HttpClient } from "effect/http/HttpClient";
import { todo, todoLayer } from "../internal/todo.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Transport from "../transport/service.ts";

/** A name that cannot be asked about, a resolver that misbehaves, or a gateway that fails. */
class EnsError extends Data.TaggedError("EnsError")<{
  readonly reason: "InvalidName" | "Gateway" | "Resolver";
  readonly message: string;
}> {}

export { EnsError as Error };

type Lookup<A> = Effect.Effect<Option.Option<A>, EnsError | Transport.Error>;

/** A naming system. */
export class Ens extends Context.Service<
  Ens,
  {
    readonly address: (
      name: string,
      options?: { readonly coinType?: number },
    ) => Lookup<Address.Address>;
    readonly name: (
      address: Address.Address,
      options?: { readonly coinType?: number },
    ) => Lookup<string>;
    readonly text: (name: string, key: string) => Lookup<string>;
    readonly avatar: (name: string) => Lookup<string>;
  }
>()("@ethect/core/Ens") {}

/** The address a name points to. `coinType` asks for another chain's address. */
export const address: (
  name: string,
  options?: { readonly coinType?: number },
) => Effect.Effect<Option.Option<Address.Address>, EnsError | Transport.Error, Ens> = () =>
  todo("Ens.address");

/** The primary name of an address, checked to point back to it. */
export const name: (
  address: Address.Address,
  options?: { readonly coinType?: number },
) => Effect.Effect<Option.Option<string>, EnsError | Transport.Error, Ens> = () => todo("Ens.name");

/** A text record of a name. */
export const text: (
  name: string,
  key: string,
) => Effect.Effect<Option.Option<string>, EnsError | Transport.Error, Ens> = () => todo("Ens.text");

/** The avatar of a name, as a URL an image can be loaded from. */
export const avatar: (
  name: string,
) => Effect.Effect<Option.Option<string>, EnsError | Transport.Error, Ens> = () =>
  todo("Ens.avatar");

/**
 * ENS through its Universal Resolver, on the chain of the transport it is given.
 * Offchain names and avatars are fetched with the `HttpClient` in context.
 */
export const layer: (options?: {
  readonly resolver?: Address.Address;
  /** Where `ipfs://` and `ar://` avatars are loaded from. */
  readonly gateways?: { readonly ipfs?: string; readonly arweave?: string };
}) => Layer.Layer<Ens, never, Transport.Transport | HttpClient> = () => todoLayer("Ens.layer");
