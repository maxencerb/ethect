/**
 * What an app keeps of a session, and what the wallet's messages do to it.
 *
 * ```text
 * wc_sessionUpdate    the accounts, methods and events, all of them again
 * chainChanged        the chain, when the wallet approved an account on it. Else it is waited for:
 *                     some wallets say the chain first, and approve it next
 * accountsChanged     the accounts it names go first, for the wallet has them selected
 * ```
 *
 * The relay gives a message twice, or late: one that is older than the last one of its kind is
 * passed over.
 */
import { DateTime, Schema } from "effect";
import * as Address from "@ethect/core/Address";
import type { Request } from "../protocol/messages.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import * as Read from "../protocol/read.ts";
import * as Sessions from "../protocol/sessions.ts";
import type { Approved } from "./service.ts";

const Properties = Schema.Record(Schema.String, Schema.Unknown);

/** What is kept of a session of an app. */
export const Record = Schema.Struct({
  ...Sessions.fields,
  /** The chain the app is on: one the wallet approved an account on. */
  chainId: Schema.Int,
  /** The chain the wallet moved to, and approved no account on so far. */
  awaited: Schema.optionalKey(Schema.Int),
  /** The accounts the wallet last said it has selected. */
  selected: Schema.Array(Address.schema),
  /** What the wallet says of itself, for all chains and by chain. */
  properties: Properties,
  scoped: Properties,
  /** The id of the last message applied, by what it changed. */
  applied: Schema.Record(Schema.String, Schema.Number),
});
export type Record = typeof Record.Type;

/** The accounts on the chain the app is on, the one the wallet has selected first. */
export const accountsOf = ({
  chainId,
  grants,
  selected,
}: Record): ReadonlyArray<Address.Address> => [
  ...new Set([
    ...selected,
    ...Namespaces.accountsOf(grants).flatMap((account) =>
      account.chainId === chainId ? [account.address] : [],
    ),
  ]),
];

/** What the wallet approved, as `Session.get` gives it. */
export const approvedOf = ({ expiry, grants }: Record): Approved => ({
  accounts: Namespaces.accountsOf(grants),
  methods: [...new Set(grants.flatMap(({ methods }) => methods))],
  events: [...new Set(grants.flatMap(({ events }) => events))],
  expiresAt: DateTime.makeUnsafe(expiry * 1000),
});

/** The app moves to a chain, or waits for the wallet to approve an account on it. */
export const movedTo =
  (chainId: number) =>
  ({ awaited: _awaited, ...record }: Record): Record =>
    Namespaces.chainsOf(record.grants).includes(chainId)
      ? { ...record, chainId }
      : { ...record, awaited: chainId };

/** Whether a message comes after the last one of its kind. */
export const isLate = ({ applied }: Record, kind: string, id: Request["id"]): boolean =>
  Number(id) <= (applied[kind] ?? 0);

const applying = (record: Record, kind: string, id: Request["id"]): Record => ({
  ...record,
  applied: { ...record.applied, [kind]: Number(id) },
});

/** `wc_sessionUpdate`: what the wallet approves from now on, with one account or more. */
export const updated =
  (id: Request["id"], grants: ReadonlyArray<Namespaces.Grant>) =>
  (before: Record): Record => {
    const { awaited, ...record } = applying(before, "update", id);
    const chains = Namespaces.chainsOf(grants);
    const approved = new Set(Namespaces.accountsOf(grants).map(({ address }) => address));
    const chainId = [awaited, record.chainId].find(
      (chain) => chain !== undefined && chains.includes(chain),
    );
    return {
      ...record,
      grants,
      selected: record.selected.filter((address) => approved.has(address)),
      chainId: chainId ?? chains[0] ?? record.chainId,
      ...(awaited === undefined || awaited === chainId ? {} : { awaited }),
    };
  };

/** `wc_sessionEvent` for the two events that change the session. Any other changes nothing. */
export const heard =
  (id: Request["id"], name: string, data: unknown, chain: unknown) =>
  (record: Record): Record => {
    if (isLate(record, name, id)) return record;
    if (name === "chainChanged") {
      const chainId = Namespaces.chainOf(data) ?? Namespaces.chainOf(chain);
      return chainId === undefined ? record : movedTo(chainId)(applying(record, name, id));
    }
    if (name === "accountsChanged") {
      const selected = (Array.isArray(data) ? data : []).flatMap(
        (account) => Namespaces.addressOf(account) ?? [],
      );
      // none is a wallet that is locked: the session is still there, and so are its accounts
      return selected.length === 0 ? record : { ...applying(record, name, id), selected };
    }
    return record;
  };

/** What the wallet says it can do on a chain: an object, or the text of one. */
const capability = (value: unknown): unknown =>
  typeof value === "string" ? Read.json(value) : value;

/** The capabilities the ecosystem writes into the properties of a session. */
const NAMES = [
  "atomic",
  "atomicBatch",
  "auxiliaryFunds",
  "flow-control",
  "paymasterService",
  "sessionKeys",
];

const capabilitiesIn = (properties: unknown): { readonly [name: string]: unknown } =>
  Object.fromEntries(
    NAMES.flatMap((name) => {
      const read = capability(Read.fields(properties)[name]);
      return typeof read === "object" && read !== null ? [[name, read]] : [];
    }),
  );

/**
 * What the session itself says of an account's capabilities on a chain, or `undefined` when it
 * says nothing, and the wallet is to be asked. What is said of the account stands in the place of
 * what is said of the chain, and either goes before what is said of every chain.
 */
export const capabilitiesOf = (
  { properties, scoped }: Record,
  address: string,
  chainId: number,
): { readonly [name: string]: unknown } | undefined => {
  const chain = Read.fields(scoped[Namespaces.nameOf(chainId)]);
  const own = Object.entries(chain).find(
    ([name]) => name.toLowerCase() === `${Namespaces.nameOf(chainId)}:${address}`.toLowerCase(),
  );
  const said = {
    ...capabilitiesIn(properties),
    ...capabilitiesIn(own === undefined ? chain : own[1]),
  };
  return Object.keys(said).length === 0 ? undefined : said;
};
