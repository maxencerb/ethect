/**
 * Where a record of a name is written, and the call that writes it.
 *
 * ```text
 * takes "node"     a resolver of ENSv1: setText(bytes32 node, ...), setAddr(bytes32 node, address)
 * takes "name"     a resolver of ENSv2: setText(bytes name, ...), setAddress(bytes name, ...),
 *                  the name as DNS writes it
 * takes "nothing"  a resolver that has neither: its records are kept elsewhere, or it is from
 *                  before 2020
 * ```
 */
import { Effect, Option } from "effect";
import * as Abi from "../abi/Abi.ts";
import type * as Call from "../call/Call.ts";
import * as Err from "../contract/Err.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/service.ts";
import { type EnsError, resolver as failed } from "./errors.ts";
import { answered, ETH, isZero, normalized } from "./lookups.ts";
import { dnsEncoded, namehash } from "./name.ts";
import * as Universal from "./resolver.ts";
import type { Resolving } from "./resolving.ts";

/** What a resolver of ENSv2 reverts with when the account may not write the record. */
export class EACUnauthorizedAccountRoles extends Err.make("EACUnauthorizedAccountRoles", {
  resource: Abi.uint256,
  roleBitmap: Abi.uint256,
  account: Abi.address,
}) {}

const byNode = {
  setText: Fn.nonpayable<[node: _, key: _, value: _]>()("setText", {
    inputs: [Abi.bytes32, Abi.string, Abi.string],
  }),
  setAddress: Fn.nonpayable<[node: _, address: _]>()("setAddr", {
    inputs: [Abi.bytes32, Abi.address],
  }),
};

const errors = [EACUnauthorizedAccountRoles] as const;
const byName = {
  setText: Fn.nonpayable<[name: _, key: _, value: _]>()("setText", {
    inputs: [Abi.bytes, Abi.string, Abi.string],
    errors,
  }),
  setAddress: Fn.nonpayable<[name: _, coinType: _, address: _]>()("setAddress", {
    inputs: [Abi.bytes, Abi.uint256, Abi.bytes],
    errors,
  }),
};

/** ERC-165: `setText(bytes,string,string)`, which a resolver of ENSv2 has. */
const SET_TEXT_BY_NAME = "0xc7279f88";

/** ERC-165: `text(bytes32,string)`, which a resolver of ENSv1 that keeps text records has. */
const TEXT_BY_NODE = "0x59d1d43c";

/** How many relays are followed, one after the other. */
const MAX_RELAYS = 4;

/** The resolver of a name, and how it takes a record. */
export interface Resolver {
  readonly address: Address.Address;
  /**
   * `"node"`: by the hash of the name (`Ens.namehash`), as the resolvers of ENSv1 do. `"name"`:
   * by the name itself, as those of ENSv2 do. `"nothing"`: it has no function `Ens.records` knows.
   */
  readonly takes: "node" | "name" | "nothing";
}

/** The calls that write the records of a name, for `Tx.send`. */
export interface Records {
  /** The contract they are sent to. */
  readonly resolver: Address.Address;
  /** Writes a text record: `"url"`, `"avatar"`, `"com.github"`. An empty value removes it. */
  readonly setText: (
    key: string,
    value: string,
  ) => Call.Write<void, InstanceType<typeof EACUnauthorizedAccountRoles>>;
  /** Writes the address of the name on Ethereum. The zero address removes it. */
  readonly setAddress: (
    address: Address.Address,
  ) => Call.Write<void, InstanceType<typeof EACUnauthorizedAccountRoles>>;
}

/** The resolver of a name, behind the relays there are, and how it takes a record. */
export const resolverOf = (
  ens: Resolving,
): ((name: string) => Effect.Effect<Option.Option<Resolver>, EnsError | Transport.Error>) => {
  /** An answer, or none from a contract that has no such function. */
  const asked = <A>(call: Call.View<A>) =>
    Effect.catchTags(Effect.asSome(ens.read(call)), {
      RevertReason: () => Effect.succeedNone,
      RevertPanic: () => Effect.succeedNone,
      RevertUnknown: () => Effect.succeedNone,
      AbiError: () => Effect.succeedNone,
    });
  const has = (to: Address.Address, id: Hex.Hex) =>
    Effect.map(asked({ to, data: Universal.supportsInterface(id) }), Option.contains(true));

  return Effect.fnUntraced(function* (name) {
    const encoded = dnsEncoded(yield* normalized(name));
    const found = yield* answered(
      ens.read({ to: ens.resolver, data: Universal.findResolver(encoded) }),
    );
    let address = Option.map(found, ({ resolver }) => resolver);
    for (let relays = 0; ; relays++) {
      if (Option.isNone(address) || isZero(address.value)) return Option.none();
      const to = address.value;
      const [behind, takesName, takesNode] = yield* Effect.all(
        [
          asked({ to, data: Universal.getResolver(encoded) }),
          has(to, SET_TEXT_BY_NAME),
          has(to, TEXT_BY_NODE),
        ],
        { concurrency: "unbounded" },
      );
      // the address of a resolver on another chain is none on this one
      if (Option.isNone(behind) || behind.value.offchain || relays === MAX_RELAYS) {
        const takes = takesName ? "name" : takesNode ? "node" : "nothing";
        return Option.some<Resolver>({ address: to, takes });
      }
      address = Option.some(behind.value.resolver);
    }
  });
};

/** The calls that write the records of a name, on the resolver it has. */
export const recordsOf = Effect.fnUntraced(function* (
  typed: string,
  found: Option.Option<Resolver>,
): Effect.fn.Return<Records, EnsError> {
  const name = yield* normalized(typed);
  if (Option.isNone(found))
    return yield* Effect.fail(failed(`${name} has no resolver: it has to be given one first`));
  const { address: to, takes } = found.value;
  if (takes === "nothing") {
    const message = `The resolver of ${name}, ${to}, has no function Ens.records can write with: give the name another resolver in the ENS app, or change the record where it is kept`;
    return yield* Effect.fail(failed(message));
  }
  const encoded = dnsEncoded(name);
  const node = namehash(name);
  return takes === "name"
    ? {
        resolver: to,
        setText: (key, value) => byName.setText(encoded, key, value).at(to),
        setAddress: (address) => byName.setAddress(encoded, BigInt(ETH), address).at(to),
      }
    : {
        resolver: to,
        setText: (key, value) => byNode.setText(node, key, value).at(to),
        setAddress: (address) => byNode.setAddress(node, address).at(to),
      };
});
