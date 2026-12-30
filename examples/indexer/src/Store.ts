import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-node";
import { Array, Context, Data, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { type Address, Hash } from "@ethect/core";
import type { Page, Source } from "./source.ts";

/** SQLite takes 32,766 values in one statement: a row of this file has at most 10. */
const ROWS_PER_INSERT = 1_000;

/** The most transfers a balance is counted from: above, one question would keep the others waiting. */
const MOST_TRANSFERS = 20_000;

/** An account with too many transfers to count its balances from them. */
export class TooMany extends Data.TaggedError("TooMany")<{ readonly message: string }> {}

/** `Ev.Page.ends` as text, and back: JSON has no `bigint`. */
const Ends = Schema.fromJsonString(
  Schema.Array(Schema.Tuple([Schema.BigIntFromString, Hash.schema])),
);

export interface TokenInfo {
  readonly symbol: string | null;
  readonly decimals: number | null;
}

export interface TransferRow {
  readonly chainId: number;
  readonly block: number;
  readonly logIndex: number;
  readonly transactionHash: string;
  readonly token: string;
  readonly sender: string;
  readonly recipient: string;
  /** In the smallest unit of the token, as text: SQLite has no integer of 256 bits. */
  readonly amount: string;
}

export interface VaultEventRow {
  readonly chainId: number;
  readonly block: number;
  readonly logIndex: number;
  readonly transactionHash: string;
  readonly vault: string;
  readonly kind: "deposit" | "withdraw";
  readonly sender: string;
  readonly owner: string;
  readonly assets: string;
  readonly shares: string;
}

/** What an account held of a token at `savedBlock`, in the smallest unit of the token. */
export interface Balance extends TokenInfo {
  readonly chainId: number;
  readonly token: string;
  readonly savedBlock: number;
  readonly units: bigint;
}

/** What a list is narrowed to. `before` is where the page before it ended. */
export interface Filter {
  /** Always one chain: a block number of one says nothing of when a block of another was mined. */
  readonly chainId: number;
  readonly contract?: Address.Address | undefined;
  readonly account?: Address.Address | undefined;
  readonly before?: { readonly block: number; readonly logIndex: number } | undefined;
  readonly limit: number;
}

const migrations = SqliteMigrator.fromRecord({
  "0001_tables": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE transfers (
      chainId INTEGER NOT NULL, block INTEGER NOT NULL, logIndex INTEGER NOT NULL,
      transactionHash TEXT NOT NULL, token TEXT NOT NULL,
      sender TEXT NOT NULL, recipient TEXT NOT NULL, amount TEXT NOT NULL,
      PRIMARY KEY (chainId, block, logIndex)
    )`;
    yield* sql`CREATE INDEX transfers_sender ON transfers (sender, block)`;
    yield* sql`CREATE INDEX transfers_recipient ON transfers (recipient, block)`;
    yield* sql`CREATE TABLE vaultEvents (
      chainId INTEGER NOT NULL, block INTEGER NOT NULL, logIndex INTEGER NOT NULL,
      transactionHash TEXT NOT NULL, vault TEXT NOT NULL, kind TEXT NOT NULL,
      sender TEXT NOT NULL, owner TEXT NOT NULL, assets TEXT NOT NULL, shares TEXT NOT NULL,
      PRIMARY KEY (chainId, block, logIndex)
    )`;
    yield* sql`CREATE INDEX vaultEvents_owner ON vaultEvents (owner, block)`;
    yield* sql`CREATE TABLE tokens (
      chainId INTEGER NOT NULL, address TEXT NOT NULL, symbol TEXT, decimals INTEGER,
      PRIMARY KEY (chainId, address)
    )`;
    // One row per source: the last block saved, and what `Ev.pages` goes on from.
    yield* sql`CREATE TABLE progress (
      chainId INTEGER NOT NULL, contract TEXT NOT NULL,
      savedBlock INTEGER NOT NULL, ends TEXT NOT NULL,
      PRIMARY KEY (chainId, contract)
    )`;
  }),
  // One for each way to narrow a list, in the order of its rows: a question that has a few answers
  // reads a few rows, however long the table is.
  "0002_indexes": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DROP INDEX transfers_sender`;
    yield* sql`DROP INDEX transfers_recipient`;
    yield* sql`DROP INDEX vaultEvents_owner`;
    for (const [table, column] of [
      ["transfers", "sender"],
      ["transfers", "recipient"],
      ["transfers", "token"],
      ["vaultEvents", "owner"],
      ["vaultEvents", "vault"],
    ] as const) {
      yield* sql`CREATE INDEX ${sql(`${table}_${column}`)}
        ON ${sql(table)} (${sql(column)}, chainId, block, logIndex)`;
    }
  }),
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const insert = (table: string, rows: ReadonlyArray<Record<string, unknown>>) =>
    Effect.forEach(
      Array.chunksOf(rows, ROWS_PER_INSERT),
      (chunk) => sql`INSERT INTO ${sql(table)} ${sql.insert(chunk)}`,
      { discard: true },
    );

  /**
   * Saves a page. What was saved from its first block on is replaced: nothing for a page that
   * follows the one before it, and the blocks the chain replaced for one that starts earlier.
   * The events and the place to start again from are one transaction: after a crash, a page is
   * there whole or not at all.
   */
  const save = Effect.fn("Store.save")(function* (source: Source, page: Page) {
    const { chainId, address } = source;
    const place = (event: Page["events"][number]) => ({
      chainId,
      block: Number(event.log.blockNumber),
      logIndex: event.log.logIndex,
      transactionHash: event.log.transactionHash,
    });
    const transfers: Array<Record<string, unknown>> = [];
    const vaultEvents: Array<Record<string, unknown>> = [];
    for (const event of page.events) {
      if (event._tag === "Transfer") {
        transfers.push({
          ...place(event),
          token: address,
          sender: event.from,
          recipient: event.to,
          amount: String(event.value),
        });
      } else {
        vaultEvents.push({
          ...place(event),
          vault: address,
          kind: event._tag === "Deposit" ? "deposit" : "withdraw",
          sender: event.sender,
          owner: event.owner,
          assets: String(event.assets),
          shares: String(event.shares),
        });
      }
    }

    const from = Number(page.fromBlock);
    yield* sql`DELETE FROM transfers WHERE chainId = ${chainId} AND token = ${address} AND block >= ${from}`;
    yield* sql`DELETE FROM vaultEvents WHERE chainId = ${chainId} AND vault = ${address} AND block >= ${from}`;
    yield* insert("transfers", transfers);
    yield* insert("vaultEvents", vaultEvents);
    yield* sql`INSERT OR REPLACE INTO progress ${sql.insert({
      chainId,
      contract: address,
      savedBlock: Number(page.toBlock),
      ends: yield* Schema.encodeEffect(Ends)(page.ends.map(({ toBlock, hash }) => [toBlock, hash])),
    })}`;
  }, sql.withTransaction);

  /** Where a source goes on from: nothing before its first page. */
  const ends = Effect.fn("Store.ends")(function* (source: Source) {
    const [row] = yield* sql<{ ends: string }>`
      SELECT ends FROM progress
      WHERE chainId = ${source.chainId} AND contract = ${source.address}`;
    if (row === undefined) return [];
    const saved = yield* Schema.decodeEffect(Ends)(row.ends);
    return saved.map(([toBlock, hash]) => ({ toBlock, hash }));
  });

  const saveToken = (source: Source, { symbol, decimals }: TokenInfo) =>
    sql`INSERT OR REPLACE INTO tokens ${sql.insert({
      chainId: source.chainId,
      address: source.address,
      symbol,
      decimals,
    })}`;

  /** The latest rows whose columns have these values, found by the index of the first one given. */
  const latest = <Row extends object>(
    table: string,
    { chainId, before, limit }: Filter,
    columns: Record<string, Address.Address | undefined>,
  ) => {
    const given = Object.entries(columns).filter(([, value]) => value !== undefined);
    return sql<Row>`
      SELECT * FROM ${sql(table)}
      ${given[0] ? sql`INDEXED BY ${sql(`${table}_${given[0][0]}`)}` : sql``}
      WHERE ${sql.and([
        sql`chainId = ${chainId}`,
        ...given.map(([column, value]) => sql`${sql(column)} = ${value}`),
        ...(before ? [sql`(block, logIndex) < (${before.block}, ${before.logIndex})`] : []),
      ])}
      ORDER BY block DESC, logIndex DESC LIMIT ${limit}`;
  };

  const transfers = (filter: Filter) => {
    const { account, contract: token, limit } = filter;
    if (account === undefined) return latest<TransferRow>("transfers", filter, { token });
    // Each side by its own index. UNION keeps one of what an account sent to itself.
    return sql<TransferRow>`
      SELECT * FROM (${latest("transfers", filter, { sender: account, token })})
      UNION SELECT * FROM (${latest("transfers", filter, { recipient: account, token })})
      ORDER BY block DESC, logIndex DESC LIMIT ${limit}`;
  };

  const vaultEvents = (filter: Filter) =>
    latest<VaultEventRow>("vaultEvents", filter, {
      owner: filter.account,
      vault: filter.contract,
    });

  /** What an account holds of each contract that is followed: what it received less what it sent. */
  const balances = (account: Address.Address) =>
    sql<TransferRow & TokenInfo & { savedBlock: number }>`
      SELECT transfers.*, symbol, decimals, (
        SELECT savedBlock FROM progress WHERE chainId = transfers.chainId AND contract = token
      ) AS savedBlock
      FROM transfers
      LEFT JOIN tokens ON tokens.chainId = transfers.chainId AND tokens.address = transfers.token
      WHERE sender = ${account} OR recipient = ${account} LIMIT ${MOST_TRANSFERS + 1}`.pipe(
      Effect.filterOrFail(
        ({ length }) => length <= MOST_TRANSFERS,
        () =>
          new TooMany({
            message: `${account} has more than ${MOST_TRANSFERS} transfers: ask the contracts for its balances`,
          }),
      ),
      Effect.map((rows) =>
        Object.values(Array.groupBy(rows, (row) => `${row.chainId}:${row.token}`)).map(
          (moves): Balance => {
            const [{ chainId, token, symbol, decimals, savedBlock }] = moves;
            let units = 0n;
            for (const { sender, recipient, amount } of moves) {
              if (recipient === account) units += BigInt(amount);
              if (sender === account) units -= BigInt(amount);
            }
            return { chainId, token, symbol, decimals, units, savedBlock };
          },
        ),
      ),
    );

  return { save, ends, saveToken, transfers, vaultEvents, balances };
});

/** The database: what was read of the chains, and where each source stands. */
export class Store extends Context.Service<Store, Effect.Success<typeof make>>()("indexer/Store") {
  /** Kept in the file `filename`, which is made with its folder when it is not there. */
  static layer(filename: string) {
    const Sqlite = Layer.unwrap(
      Effect.sync(() => {
        mkdirSync(dirname(filename), { recursive: true });
        return SqliteClient.layer({ filename });
      }),
    );
    return Layer.effect(Store)(make).pipe(
      Layer.provide(SqliteMigrator.layer({ loader: migrations })),
      Layer.provide(Sqlite),
    );
  }
}
