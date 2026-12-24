/**
 * What a wallet approves, by chain. On the wire (CAIP-25) it is an object of namespaces:
 *
 * ```text
 * { "eip155": { accounts: ["eip155:1:0x…", "eip155:10:0x…"], methods: […], events: […] } }
 * { "eip155:1": { accounts: ["eip155:1:0x…"], methods: […], events: […] } }      also valid
 * ```
 *
 * The chains are read from the accounts: `chains` may be there or not, and a chain with no account
 * is of no use. A namespace that is not Ethereum's is left out.
 */
import { Option, Schema } from "effect";
import * as Address from "@ethect/core/Address";
import * as Read from "./read.ts";

export interface Account {
  readonly address: Address.Address;
  readonly chainId: number;
}

/** One namespace as it was approved: these accounts, for these methods, with these events. */
export interface Grant {
  readonly accounts: ReadonlyArray<Account>;
  readonly methods: ReadonlyArray<string>;
  readonly events: ReadonlyArray<string>;
}

/** As it is kept in a store. */
export const Grant: Schema.Codec<Grant, unknown> = Schema.Struct({
  accounts: Schema.Array(Schema.Struct({ address: Address.schema, chainId: Schema.Int })),
  methods: Schema.Array(Schema.String),
  events: Schema.Array(Schema.String),
});

const NAMESPACE = "eip155";

/** The name of a chain on the wire (CAIP-2). */
export const nameOf = (chainId: number): string => `${NAMESPACE}:${chainId}`;

/** `eip155:1`, or `1`, or `0x1`, or 1: a chain however a wallet writes it. */
export const chainOf = (value: unknown): number | undefined => {
  const written = typeof value === "string" ? value.replace(/^eip155:/, "") : value;
  const chainId =
    typeof written === "string" && /^(\d+|0x[0-9a-f]+)$/i.test(written) ? Number(written) : written;
  const read = Read.count(chainId);
  return read !== undefined && read > 0 ? read : undefined;
};

/**
 * An address however a wallet writes it: `0x…`, or an account `eip155:1:0x…` (CAIP-10). Its case
 * is not checked: a wallet that writes a wrong checksum still means that address.
 */
export const addressOf = (value: unknown): Address.Address | undefined =>
  Option.getOrUndefined(
    Option.getSuccess(
      Address.makeResult(
        Read.text(value)
          .replace(/^eip155:\d+:/, "")
          .toLowerCase(),
      ),
    ),
  );

const accountOf = (value: string): ReadonlyArray<Account> => {
  const chainId = chainOf(/^(eip155:\d+):/.exec(value)?.[1]);
  const address = addressOf(value);
  return chainId === undefined || address === undefined ? [] : [{ address, chainId }];
};

const distinct = <A>(values: ReadonlyArray<A>, key: (value: A) => unknown): ReadonlyArray<A> => [
  ...new Map(values.map((value) => [key(value), value])).values(),
];

/** What the namespaces of a message approve on Ethereum's chains. */
export const read = (namespaces: unknown): ReadonlyArray<Grant> =>
  Object.entries(Read.fields(namespaces))
    .filter(([name]) => name === NAMESPACE || name.startsWith(`${NAMESPACE}:`))
    .map(([, namespace]) => {
      const { accounts, methods, events } = Read.fields(namespace);
      return {
        accounts: distinct(
          Read.texts(accounts).flatMap(accountOf),
          ({ address, chainId }) => `${chainId}:${address}`,
        ),
        methods: [...new Set(Read.texts(methods))],
        events: [...new Set(Read.texts(events))],
      };
    })
    .filter(({ accounts }) => accounts.length > 0);

/** The accounts approved, in the wallet's order. */
export const accountsOf = (grants: ReadonlyArray<Grant>): ReadonlyArray<Account> =>
  distinct(
    grants.flatMap(({ accounts }) => accounts),
    ({ address, chainId }) => `${chainId}:${address}`,
  );

/** The chains approved: those with an account. */
export const chainsOf = (grants: ReadonlyArray<Grant>): ReadonlyArray<number> => [
  ...new Set(accountsOf(grants).map(({ chainId }) => chainId)),
];

/** The grants that hold on a chain. */
const on = (grants: ReadonlyArray<Grant>, chainId: number) =>
  grants.filter(({ accounts }) => accounts.some((account) => account.chainId === chainId));

/** Whether a method was approved for a chain. */
export const allows = (grants: ReadonlyArray<Grant>, chainId: number, method: string): boolean =>
  on(grants, chainId).some(({ methods }) => methods.includes(method));

/** What an app asks for: one namespace with all of it, none of which the wallet has to approve. */
export const proposed = (
  chainIds: ReadonlyArray<number>,
  methods: ReadonlyArray<string>,
  events: ReadonlyArray<string>,
) => ({
  [NAMESPACE]: {
    chains: [...new Set(chainIds)].map(nameOf),
    methods: [...new Set(methods)],
    events: [...new Set(events)],
  },
});
