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
import { Effect, Option, Result } from "effect";
import * as Abi from "../abi/Abi.ts";
import type * as Call from "../call/Call.ts";
import * as Err from "../contract/Err.ts";
import * as Fn from "../contract/Fn.ts";
import { encodeData } from "../contract/internal/function.ts";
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

/** Several calls of the resolver in one, as the account that sends it: all of them, or none. */
const multicall = Fn.nonpayable<[calls: _]>()("multicall", {
  inputs: [Abi.array(Abi.bytes)],
  outputs: Abi.array(Abi.bytes),
  errors,
});

/** ERC-165: `setText(bytes,string,string)`, which a resolver of ENSv2 has. */
const SET_TEXT_BY_NAME = "0xc7279f88";

/** ERC-165: `text(bytes32,string)`, which a resolver of ENSv1 that keeps text records has. */
const TEXT_BY_NODE = "0x59d1d43c";

/** ERC-165: `resolve(bytes,bytes)` of ENSIP-10, which one that answers for names under another has. */
const WILDCARD = "0x9061b923";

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
  /** Whether it takes several records in one transaction. Those from before 2020 do not. */
  readonly multicall: boolean;
}

/** A call that writes a record, or several. */
type Write<A = void> = Call.Write<A, InstanceType<typeof EACUnauthorizedAccountRoles>>;

/** What to change of a name: what is left out, or `undefined`, stays as it is. */
export interface Changes {
  /** The address of the name on Ethereum. The zero address removes it. */
  readonly address?: Address.Address | undefined;
  /** The text records to write, by key. An empty value removes the record. */
  readonly text?: { readonly [key: string]: string | undefined } | undefined;
}

/** The calls that write the records of a name, for `Tx.send`. */
export interface Records {
  /** The contract they are sent to. */
  readonly resolver: Address.Address;
  /** Writes a text record: `"url"`, `"avatar"`, `"com.github"`. An empty value removes it. */
  readonly setText: (key: string, value: string) => Write;
  /** Writes the address of the name on Ethereum. The zero address removes it. */
  readonly setAddress: (address: Address.Address) => Write;
  /**
   * Writes several records, in one transaction: all of them, or none.
   *
   * ```ts
   * yield* Tx.send(records.set({ text: { url: "https://alice.example", "com.github": "alice" } }))
   * ```
   *
   * It is a list, for `Tx.send`: of one call, when the resolver takes several records in one
   * (`Ens.Resolver` `multicall`). One from before 2020 does not, and the list has a call for each
   * record. It is empty when nothing is to change.
   */
  readonly set: (changes: Changes) => ReadonlyArray<Write<unknown>>;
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
    // how far in the name the one that has a resolver starts: past the first byte, it is a parent
    const parents = Option.exists(found, ({ offset }) => offset > 0n);
    for (let relays = 0; ; relays++) {
      if (Option.isNone(address) || isZero(address.value)) return Option.none();
      const to = address.value;
      const [behind, takesName, takesNode, several, answers] = yield* Effect.all(
        [
          asked({ to, data: Universal.getResolver(encoded) }),
          has(to, SET_TEXT_BY_NAME),
          has(to, TEXT_BY_NODE),
          // most that have it do not say so by ERC-165: it is called, with nothing to do
          asked({ to, data: Universal.multicall([]) }),
          // of what a relay gives, the relay has seen to it
          parents && relays === 0 ? has(to, WILDCARD) : Effect.succeed(true),
        ],
        { concurrency: "unbounded" },
      );
      // the address of a resolver on another chain is none on this one
      if (Option.isNone(behind) || behind.value.offchain || relays === MAX_RELAYS) {
        // it would take a record of this name, and the Universal Resolver would not ask it for one
        if (!answers) return Option.none();
        const takes = takesName ? "name" : takesNode ? "node" : "nothing";
        return Option.some<Resolver>({ address: to, takes, multicall: Option.isSome(several) });
      }
      address = Option.some(behind.value.resolver);
    }
  });
};

/**
 * Whether an account may write every text record of a name, and its address: the calls that would
 * are run as the account, and nothing is sent. A name whose records cannot be written has nobody
 * who may.
 */
export const writableBy = (
  ens: Resolving,
): ((
  name: string,
  account: Address.Address,
) => Effect.Effect<boolean, EnsError | Transport.Error>) => {
  const resolving = resolverOf(ens);
  return Effect.fnUntraced(function* (name, account) {
    const found = yield* resolving(name);
    if (Option.isNone(found) || found.value.takes === "nothing") return false;
    const records = yield* recordsOf(name, found);
    // no key: on ENSv2 an account can be let write one key alone, and that is not every record
    const calls = records.set({ address: account, text: { "": "" } });
    return yield* Effect.forEach(calls, (call) => ens.attempt(call, account), {
      concurrency: "unbounded",
    }).pipe(
      Effect.as(true),
      Effect.catchTags({
        EACUnauthorizedAccountRoles: () => Effect.succeed(false),
        RevertReason: () => Effect.succeed(false),
        RevertPanic: () => Effect.succeed(false),
        RevertUnknown: () => Effect.succeed(false),
        AbiError: ({ message }) => Effect.fail(failed(message)),
      }),
    );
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
  const write: Pick<Records, "setText" | "setAddress"> =
    takes === "name"
      ? {
          setText: (key, value) => byName.setText(encoded, key, value).at(to),
          setAddress: (address) => byName.setAddress(encoded, BigInt(ETH), address).at(to),
        }
      : {
          setText: (key, value) => byNode.setText(node, key, value).at(to),
          setAddress: (address) => byNode.setAddress(node, address).at(to),
        };
  return {
    resolver: to,
    ...write,
    set: ({ address, text = {} }) => {
      const calls = [
        ...(address === undefined ? [] : [write.setAddress(address)]),
        ...Object.entries(text).flatMap(([key, value]) =>
          value === undefined ? [] : [write.setText(key, value)],
        ),
      ];
      if (calls.length < 2 || !found.value.multicall) return calls;
      const data = Result.all(calls.map((call) => encodeData(call.data)));
      // a value that does not encode: its own call fails with what is wrong, and none is signed
      return Result.isFailure(data) ? calls : [multicall(data.success).at(to)];
    },
  };
});
