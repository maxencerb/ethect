/**
 * What an app asks for, and what a wallet approves, by chain. On the wire (CAIP-25) both are an
 * object of namespaces:
 *
 * ```text
 * { "eip155": { accounts: ["eip155:1:0x…", "eip155:10:0x…"], methods: […], events: […] } }
 * { "eip155:1": { accounts: ["eip155:1:0x…"], methods: […], events: […] } }      also valid
 * ```
 *
 * The chains approved are read from the accounts: `chains` may be there or not, and a chain with no
 * account is of no use. A namespace that is not Ethereum's is left out.
 *
 * An app asks in two objects. What is `required` has to be approved whole, and what is `optional`
 * in any part. Apps of today require nothing.
 */
import { Option, Result, Schema } from "effect";
import * as Address from "@ethect/core/Address";
import * as Read from "./read.ts";

/** An account of a session, on one of its chains. */
export interface Account {
  readonly address: Address.Address;
  readonly chainId: number;
}

/** One namespace as it was approved: these accounts, for these methods, with these events. */
export type Grant = {
  readonly accounts: ReadonlyArray<Account>;
  readonly methods: ReadonlyArray<string>;
  readonly events: ReadonlyArray<string>;
};

/** As it is kept in a store. */
export const Grant: Schema.Codec<Grant, unknown> = Schema.Struct({
  accounts: Schema.Array(Schema.Struct({ address: Address.schema, chainId: Schema.Int })),
  methods: Schema.Array(Schema.String),
  events: Schema.Array(Schema.String),
});

const NAMESPACE = "eip155";

/** One namespace of a message, of an app or of a wallet. */
const namespaceOf = Read.reading(
  Schema.Struct({
    chains: Read.field(Schema.Array(Schema.Unknown)),
    accounts: Read.field(Schema.Array(Schema.Unknown)),
    methods: Read.field(Schema.Array(Schema.Unknown)),
    events: Read.field(Schema.Array(Schema.Unknown)),
  }),
);

/** Whether a namespace is Ethereum's: `eip155`, or one chain of it. */
const isOurs = (name: string) => name === NAMESPACE || name.startsWith(`${NAMESPACE}:`);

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
    .filter(([name]) => isOurs(name))
    .map(([, namespace]) => {
      const { accounts, methods, events } = namespaceOf(namespace);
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

/** All that the grants of a session allow, as one. */
export const whole = (grants: ReadonlyArray<Grant>): Grant => ({
  accounts: accountsOf(grants),
  methods: [...new Set(grants.flatMap(({ methods }) => methods))],
  events: [...new Set(grants.flatMap(({ events }) => events))],
});

/** The chains approved: those with an account. */
export const chainsOf = (grants: ReadonlyArray<Grant>): ReadonlyArray<number> => [
  ...new Set(accountsOf(grants).map(({ chainId }) => chainId)),
];

/** The accounts approved on a chain. */
export const accountsOn = (
  grants: ReadonlyArray<Grant>,
  chainId: number,
): ReadonlyArray<Address.Address> =>
  accountsOf(grants).flatMap((account) => (account.chainId === chainId ? [account.address] : []));

/** The grants that hold on a chain. */
const on = (grants: ReadonlyArray<Grant>, chainId: number) =>
  grants.filter(({ accounts }) => accounts.some((account) => account.chainId === chainId));

/** Whether a method was approved for a chain. */
export const allows = (grants: ReadonlyArray<Grant>, chainId: number, method: string): boolean =>
  on(grants, chainId).some(({ methods }) => methods.includes(method));

/** Whether an event was approved for a chain. */
export const tells = (grants: ReadonlyArray<Grant>, chainId: number, event: string): boolean =>
  on(grants, chainId).some(({ events }) => events.includes(event));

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

/** The chains, methods and events of one side, in its order. */
interface Scope {
  readonly chains: ReadonlyArray<number>;
  readonly methods: ReadonlyArray<string>;
  readonly events: ReadonlyArray<string>;
}

/** What an app asks for: all of it, what it requires included. */
export interface Asked extends Scope {
  /** What it does not go without. */
  readonly required: Scope;
  /** Whether it names nothing: then it takes what the wallet has. */
  readonly anything: boolean;
}

/** Why there can be no session, with the code of the protocol. */
export interface Problem {
  readonly code: number;
  readonly message: string;
}

const problem = (code: number, message: string) => Result.fail<Problem>({ code, message });

/** `eip155`, or `eip155:1` (CAIP-2). */
const NAME = /^([-a-z0-9]{3,8})(?::([-_a-zA-Z0-9]{1,32}))?$/;

/** The chains of a namespace: those it lists, or the one it is named by. */
const chainsIn = (name: string, namespace: unknown): ReadonlyArray<unknown> => {
  const { chains = [] } = namespaceOf(namespace);
  return NAME.exec(name)?.[2] === undefined ? chains : [name, ...chains];
};

/** The events that change a session: an app asks for them, and a wallet tells them. */
export const EVENTS: ReadonlyArray<string> = ["chainChanged", "accountsChanged"];

/**
 * The longest name of an event that is read, and how many are: a wallet approves them all, and
 * keeps them.
 */
const LONGEST = 100;
const MOST = 50;

const isEvent = (name: string) => name.trim() !== "" && name.length <= LONGEST;

const scopeOf = (namespaces: unknown): Scope => {
  const ours = Object.entries(Read.fields(namespaces)).filter(([name]) => isOurs(name));
  const all = (key: "methods" | "events") => [
    ...new Set(ours.flatMap(([, namespace]) => Read.texts(namespaceOf(namespace)[key]))),
  ];
  const chains = ours.flatMap(([name, namespace]) =>
    chainsIn(name, namespace).flatMap((chain) => chainOf(chain) ?? []),
  );
  return {
    chains: [...new Set(chains)],
    methods: all("methods"),
    events: all("events").filter(isEvent).slice(0, MOST),
  };
};

/** What keeps a required namespace from being read, if anything. */
const unreadable = (name: string, namespace: unknown): Problem | undefined => {
  const [, kind] = NAME.exec(name) ?? [];
  if (kind === undefined) {
    return { code: 5104, message: `Namespace formatting must match CAIP-2: "${Read.short(name)}"` };
  }
  const chains = chainsIn(name, namespace);
  if (chains.length === 0) return { code: 5100, message: "Chains must not be empty" };
  const stray = chains.find((chain) => NAME.exec(Read.text(chain))?.[2] === undefined);
  if (stray !== undefined) {
    return {
      code: 5100,
      message: `Chains must be CAIP-2 compliant: ${Read.short(JSON.stringify(stray))}`,
    };
  }
  if (chains.some((chain) => NAME.exec(Read.text(chain))![1] !== kind)) {
    return { code: 5100, message: "Chains must be defined in matching namespace" };
  }
  if (kind !== NAMESPACE) {
    return {
      code: 5104,
      message: `The app needs an account of ${kind}, and this wallet has Ethereum's alone`,
    };
  }
  return undefined;
};

/**
 * What a proposal asks for. One whose requirements cannot be read is refused, since they cannot be
 * met. What is optional and cannot be read is left out.
 */
export const asked = (required: unknown, optional: unknown): Result.Result<Asked, Problem> => {
  for (const [name, namespace] of Object.entries(Read.fields(required))) {
    const why = unreadable(name, namespace);
    if (why !== undefined) return Result.fail(why);
  }
  const needed = scopeOf(required);
  const wished = scopeOf(optional);
  const both = <A>(key: (scope: Scope) => ReadonlyArray<A>) => [
    ...new Set([...key(needed), ...key(wished)]),
  ];
  return Result.succeed({
    required: needed,
    chains: both(({ chains }) => chains),
    methods: both(({ methods }) => methods),
    events: both(({ events }) => events),
    anything: [required, optional].every((all) => Object.keys(Read.fields(all)).length === 0),
  });
};

/** The accounts on each of the chains. */
export const across = (
  chains: ReadonlyArray<number>,
  addresses: ReadonlyArray<Address.Address>,
): ReadonlyArray<Account> =>
  [...new Set(chains)].flatMap((chainId) =>
    [...new Set(addresses)].map((address) => ({ address, chainId })),
  );

/**
 * What a wallet approves of what an app asks: the part of it the wallet has, and no more. There is
 * none when they share no chain, or when the wallet lacks what the app requires.
 *
 * The chains are in the order of the app, which starts on the first one. Every event it asks for is
 * approved: an event is for the wallet to send, or not.
 */
export const agreed = (
  { anything, chains, events, methods, required }: Asked,
  has: {
    readonly chains: ReadonlyArray<number>;
    readonly accounts: ReadonlyArray<Address.Address>;
    readonly methods: ReadonlyArray<string>;
  },
): Result.Result<Grant, Problem> => {
  const lacks = <A>(needed: ReadonlyArray<A>, had: ReadonlyArray<A>) =>
    needed.filter((one) => !had.includes(one));
  if (has.accounts.length === 0) return problem(5103, "The wallet offers no account");
  const [chain] = lacks(required.chains, has.chains);
  if (chain !== undefined) {
    return problem(5100, `The app requires chain ${chain}, which the wallet does not offer`);
  }
  const [method] = lacks(required.methods, has.methods);
  if (method !== undefined) {
    return problem(5101, `The app requires ${Read.short(method)}, which the wallet does not offer`);
  }
  const shared = anything ? has.chains : chains.filter((id) => has.chains.includes(id));
  if (shared.length === 0) {
    return problem(
      5100,
      `The wallet offers no chain the app asked for: it asked for ${chains.join(", ")}, and the wallet has ${has.chains.join(", ")}`,
    );
  }
  return Result.succeed({
    accounts: across(shared, has.accounts),
    methods: anything
      ? [...new Set(has.methods)]
      : methods.filter((name) => has.methods.includes(name)),
    events: anything ? EVENTS : events,
  });
};

/** A grant as it is sent, with each address in its EIP-55 form. */
export const written = ({ accounts, events, methods }: Grant) => ({
  [NAMESPACE]: {
    chains: [...new Set(accounts.map(({ chainId }) => nameOf(chainId)))],
    accounts: accounts.map(
      ({ address, chainId }) => `${nameOf(chainId)}:${Address.checksum(address)}`,
    ),
    methods,
    events,
  },
});
