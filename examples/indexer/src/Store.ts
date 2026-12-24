import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-node";
import { Array, Context, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import type { Address, Hash } from "@ethect/core";
import type { Page, Source } from "./source.ts";

/**
 * How many pages of a source are remembered with their hash. A reorg that happens while the
 * indexer is stopped is found by comparing them with the chain.
 */
const REMEMBERED = 256;

/** SQLite takes 32,766 values in one statement: a row of this file has at most 10. */
const ROWS_PER_INSERT = 1_000;

/** The last block of a page that was saved, and its hash. */
export interface SavedBlock {
  readonly number: bigint;
  readonly hash: Hash.Hash;
}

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
    // One row per page saved: the last one says where a source stands.
    yield* sql`CREATE TABLE pages (
      chainId INTEGER NOT NULL, contract TEXT NOT NULL,
      toBlock INTEGER NOT NULL, hash TEXT NOT NULL,
      PRIMARY KEY (chainId, contract, toBlock)
    )`;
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
    yield* sql`DELETE FROM pages WHERE chainId = ${chainId} AND contract = ${address} AND toBlock >= ${from}`;
    yield* insert("transfers", transfers);
    yield* insert("vaultEvents", vaultEvents);
    yield* sql`INSERT INTO pages ${sql.insert({
      chainId,
      contract: address,
      toBlock: Number(page.toBlock),
      hash: page.hash,
    })}`;
    yield* sql`DELETE FROM pages WHERE chainId = ${chainId} AND contract = ${address} AND toBlock <= (
      SELECT toBlock FROM pages WHERE chainId = ${chainId} AND contract = ${address}
      ORDER BY toBlock DESC LIMIT 1 OFFSET ${REMEMBERED}
    )`;
  }, sql.withTransaction);

  /** The last blocks saved of a source, the latest first. */
  const savedBlocks = (source: Source) =>
    sql<{ toBlock: number; hash: Hash.Hash }>`
      SELECT toBlock, hash FROM pages
      WHERE chainId = ${source.chainId} AND contract = ${source.address}
      ORDER BY toBlock DESC`.pipe(
      Effect.map((rows) =>
        rows.map(({ toBlock, hash }): SavedBlock => ({ number: BigInt(toBlock), hash })),
      ),
    );

  const saveToken = (source: Source, { symbol, decimals }: TokenInfo) =>
    sql`INSERT OR REPLACE INTO tokens ${sql.insert({
      chainId: source.chainId,
      address: source.address,
      symbol,
      decimals,
    })}`;

  const older = ({ chainId, before }: Pick<Filter, "chainId" | "before">) => [
    sql`chainId = ${chainId}`,
    ...(before === undefined
      ? []
      : [sql`(block, logIndex) < (${before.block}, ${before.logIndex})`]),
  ];

  const transfers = ({ contract, account, limit, ...filter }: Filter) =>
    sql<TransferRow>`
      SELECT * FROM transfers
      WHERE ${sql.and([
        ...older(filter),
        ...(contract === undefined ? [] : [sql`token = ${contract}`]),
        ...(account === undefined ? [] : [sql`(sender = ${account} OR recipient = ${account})`]),
      ])}
      ORDER BY block DESC, logIndex DESC LIMIT ${limit}`;

  const vaultEvents = ({ contract, account, limit, ...filter }: Filter) =>
    sql<VaultEventRow>`
      SELECT * FROM vaultEvents
      WHERE ${sql.and([
        ...older(filter),
        ...(contract === undefined ? [] : [sql`vault = ${contract}`]),
        ...(account === undefined ? [] : [sql`owner = ${account}`]),
      ])}
      ORDER BY block DESC, logIndex DESC LIMIT ${limit}`;

  /** What an account holds of each contract that is followed: what it received less what it sent. */
  const balances = (account: Address.Address) =>
    sql<TransferRow & TokenInfo & { savedBlock: number }>`
      SELECT transfers.*, symbol, decimals, (
        SELECT MAX(toBlock) FROM pages WHERE chainId = transfers.chainId AND contract = token
      ) AS savedBlock
      FROM transfers
      LEFT JOIN tokens ON tokens.chainId = transfers.chainId AND tokens.address = transfers.token
      WHERE sender = ${account} OR recipient = ${account}`.pipe(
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

  return { save, savedBlocks, saveToken, transfers, vaultEvents, balances };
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
