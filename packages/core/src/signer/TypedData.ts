/**
 * EIP-712 typed data, checked where it is written: a struct with a name, from the types of
 * `Abi`. The struct writes the data to sign, and is a type itself, for a field of another.
 *
 * `Signer.signTypedData` signs what it writes. Typed data that comes as JSON, from a server or
 * another app, goes to it as it is.
 */
import { Pipeable } from "effect";
import type * as Abi from "../abi/Abi.ts";
import { layoutOf, structLayout } from "../abi/codec/layout.ts";
import { codecOf, isStop, isType, TypeId } from "../abi/Type.ts";
import { struct } from "../abi/types/struct.ts";
import type { Solidity, TypeOf } from "../internal/abi.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Signer from "./Signer.ts";

/** Typed data to sign, as `Signer.signTypedData` takes it: what a {@link Struct} writes. */
export type TypedData = Signer.TypedData;

/**
 * Ties a signature to one app, one chain and one contract, so that it cannot be used elsewhere.
 * Give exactly the fields the contract has: with one more or one less, it refuses the signature.
 */
export interface Domain {
  readonly name?: string;
  readonly version?: string;
  readonly chainId?: number | bigint;
  readonly verifyingContract?: Address.Address;
  readonly salt?: Hex.Hex;
}

/**
 * A struct of typed data. Called with a domain and a message, it gives the data to sign. It is
 * also a type of `Abi`: a field of another struct, `Abi.array(Item)`, or what `Abi.encode` takes.
 */
export interface Struct<A> extends Abi.Reference<A> {
  (data: { readonly domain: Domain; readonly message: NoInfer<A> }): Signer.TypedData;
  /** The name it is written under: the primary type of the data it gives. */
  readonly name: string;
}

type Fields = Signer.TypedData["types"][string];

/**
 * The structs `name` is made of, each under its name with its fields, itself included, and the
 * name it is signed under. What cannot be signed is written as a type nothing declares, and
 * signing refuses it by name: a type EIP-712 has no name for, `(address,uint256)`, a second
 * struct under one name, `another Item`, or fields `Abi` refuses, with its reason.
 */
const typesOf = (
  name: string,
  fields: Abi.Fields,
): Pick<Signer.TypedData, "types" | "primaryType"> => {
  const declared = new Map<string, Fields>();

  const declare = (name: string, fields: Abi.Fields): string => {
    const layout = structLayout(fields);
    if (layout.kind === "invalid") return `${name} (${layout.reason})`;
    const written = Object.entries(fields).map(([name, type]) => ({ name, type: nameOf(type) }));
    const before = declared.get(name);
    // two structs under one name: a wallet would sign one as the other
    if (before !== undefined && JSON.stringify(before) !== JSON.stringify(written)) {
      return `another ${name}`;
    }
    declared.set(name, written);
    return name;
  };

  const nameOf = (type: Abi.Type<any, any>): string => {
    const written = layoutOf(type).signature;
    if (!isType(type)) return written;
    const { source } = codecOf(type);
    switch (source.kind) {
      case "struct":
        return source.name === undefined ? written : declare(source.name, source.fields);
      case "array":
        return `${nameOf(source.item)}[${source.length ?? ""}]`;
      case "map":
        return nameOf(source.from);
      // a value of it is written with the first
      case "oneOf":
        return nameOf(source.types[0]!);
      default:
        return written;
    }
  };

  const primaryType = declare(name, fields);
  return { types: Object.fromEntries(declared), primaryType };
};

/**
 * A struct of typed data, by its name and its fields in the order the contract has them:
 *
 * ```ts
 * const Item = TypedData.make("Item", { token: Abi.address, amount: Abi.uint256 });
 * const Order = TypedData.make("Order", { maker: Abi.address, items: Abi.array(Item) });
 *
 * Signer.signTypedData(Order({ domain, message: { maker, items: [{ token, amount }] } }));
 * ```
 *
 * ```text
 * service   none: it is arithmetic
 * RPC       none
 * ```
 *
 * Nothing here fails. A value that is none of its type, a struct inside another that has no name
 * (`Abi.struct`), two structs under one name with other fields, or fields `Abi.struct` refuses:
 * `Signer.signTypedData` fails with it, before anything is asked, and its message says where. A
 * type that can fail, `Abi.mapOrFail`'s, cannot be a field: it does not compile.
 */
export const make = <const F extends { readonly [name: string]: Abi.Type<any, never> }>(
  name: string,
  fields: F & Solidity<F>,
): Struct<TypeOf<F>> => {
  const codec = codecOf(struct<Abi.Fields>(fields));
  const written = typesOf(name, fields);
  const write = ({ domain, message }: { readonly domain: Domain; readonly message: unknown }) => {
    const plain = codec.toPlain(message);
    return {
      domain: { ...domain },
      ...written,
      // what is no value of the struct is left as it is: signing says why
      message: isStop(plain) ? message : plain,
    };
  };
  const named = { ...codec, source: { kind: "struct", fields, name } };
  return Object.defineProperty(
    Object.assign(write, Pipeable.Prototype, { [TypeId]: named, reference: true }),
    "name",
    { value: name },
  ) as never;
};
