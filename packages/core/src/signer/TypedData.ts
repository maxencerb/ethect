/**
 * EIP-712 typed data, checked where it is written: a struct with a name, from the types of
 * `Abi`. The struct writes the data to sign, and is a type itself, for a field of another.
 *
 * `Signer.signTypedData` signs what it writes. Typed data that comes as JSON, from a server or
 * another app, goes to it as it is.
 */
import { Pipeable } from "effect";
import type * as Abi from "../abi/Abi.ts";
import { layoutOf } from "../abi/codec/layout.ts";
import { codecOf, isStop, isType, TypeId } from "../abi/Type.ts";
import { struct } from "../abi/types/struct.ts";
import type { Solidity, TypeOf } from "../internal/abi.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Signer from "./Signer.ts";

/**
 * What a signature is for, so that it is good for nothing else: the app, its version, its chain
 * and the contract that checks it. A field left out is not in the domain that is signed: the
 * contract says which ones it has.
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
 * The structs `name` is made of, each under its name with its fields, itself included. A type
 * EIP-712 has no name for is written as `Abi` writes it, `(address,uint256)`: signing refuses
 * it, and names the field.
 */
const typesOf = (name: string, fields: Abi.Fields): Signer.TypedData["types"] => {
  const declared = new Map<string, Fields>();

  const declare = (name: string, fields: Abi.Fields): string => {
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

  declare(name, fields);
  return Object.fromEntries(declared);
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
 * (`Abi.struct`), or two structs under one name are refused by `Signer.signTypedData`, before
 * anything is asked, with the field in its message. A type that can fail, `Abi.mapOrFail`'s, is
 * no field: it does not compile.
 */
export const make = <const F extends { readonly [name: string]: Abi.Type<any, never> }>(
  name: string,
  fields: F & Solidity<F>,
): Struct<TypeOf<F>> => {
  const codec = codecOf(struct<Abi.Fields>(fields));
  const types = typesOf(name, fields);
  const write = ({ domain, message }: { readonly domain: Domain; readonly message: unknown }) => {
    const plain = codec.toPlain(message);
    return {
      domain: { ...domain },
      types,
      primaryType: name,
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
