import { SqliteClient } from "@effect/sql-sqlite-node";
import { Clock, Context, Duration, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import type { Address, Hex } from "@ethect/core";
import { codeOf, type NewDevice, type Owner } from "../shared.ts";

interface Row {
  readonly id: string;
  readonly public_key: Hex.Hex;
  readonly name: string;
  readonly joins: number;
  readonly account: Address.Address | null;
  readonly owner_index: number | null;
}

const deviceOf = (row: Row) => ({
  passkey: { id: row.id, publicKey: row.public_key },
  name: row.name,
  joins: row.joins === 1,
  account: row.account,
  ownerIndex: row.owner_index,
});
export type Known = ReturnType<typeof deviceOf>;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // `account` without `owner_index`: the account it was invited to, which has not let it in yet.
  yield* sql`CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY, public_key TEXT NOT NULL UNIQUE, code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL, joins INTEGER NOT NULL, account TEXT, owner_index INTEGER
  )`;
  yield* sql`CREATE TABLE IF NOT EXISTS paid (
    account TEXT NOT NULL, nonce TEXT NOT NULL, at INTEGER NOT NULL, cost INTEGER NOT NULL,
    PRIMARY KEY (account, nonce)
  )`;

  return {
    /** Keeps a device. What is kept under an id does not change: an address depends on it. */
    add: ({ passkey: { id, publicKey }, name, joins }: NewDevice, owner: Owner | null) =>
      sql`INSERT OR IGNORE INTO devices ${sql.insert({
        id,
        public_key: publicKey,
        code: codeOf(publicKey),
        name,
        joins: joins ? 1 : 0,
        account: owner?.address ?? null,
        owner_index: owner?.ownerIndex ?? null,
      })}`,
    byId: (id: string) =>
      Effect.map(sql<Row>`SELECT * FROM devices WHERE id = ${id}`, ([row]) => row && deviceOf(row)),
    /** The device that shows this code, while it has no account. */
    byCode: (code: string) =>
      Effect.map(
        sql<Row>`SELECT * FROM devices WHERE code = ${code} AND joins = 1 AND owner_index IS NULL`,
        ([row]) => row && deviceOf(row),
      ),
    invite: (code: string, account: Address.Address) =>
      sql`UPDATE devices SET account = ${account} WHERE code = ${code} AND owner_index IS NULL`,
    letIn: (id: string, ownerIndex: number) =>
      sql`UPDATE devices SET owner_index = ${ownerIndex} WHERE id = ${id}`,

    /** The names of the devices of an account, the first one first. */
    namesOf: (account: Address.Address) =>
      sql<{ name: string }>`
        SELECT name FROM devices WHERE account = ${account} AND owner_index IS NOT NULL
        ORDER BY owner_index`.pipe(Effect.map((rows) => rows.map(({ name }) => name))),
    isAccount: (account: Address.Address) =>
      Effect.map(
        sql`SELECT 1 FROM devices WHERE account = ${account} AND owner_index IS NOT NULL LIMIT 1`,
        (rows) => rows.length > 0,
      ),

    /**
     * Takes one of the operations an account is given a day, and its cost from what is spent a day for
     * everybody. The same nonce counts once, for the dearest: of all the operations signed with it, one
     * can run.
     */
    pay: (
      { account, nonce, cost }: { account: Address.Address; nonce: string; cost: bigint },
      { perDay, inAll }: { perDay: number; inAll: bigint },
    ) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const since = now - Duration.toMillis("1 day");
        const [taken] = yield* sql`
          INSERT INTO paid (account, nonce, at, cost)
          SELECT ${account}, ${nonce}, ${now}, ${cost} WHERE (
            SELECT count(*) FROM paid WHERE account = ${account} AND at > ${since} AND nonce <> ${nonce}
          ) < ${perDay} AND (
            SELECT coalesce(sum(cost), 0) FROM paid
            WHERE at > ${since} AND (account <> ${account} OR nonce <> ${nonce})
          ) + ${cost} <= ${inAll}
          ON CONFLICT DO UPDATE SET at = excluded.at, cost = max(cost, excluded.cost)
          RETURNING account`;
        return taken !== undefined;
      }),
  };
});

/** The devices of everyone, and what the app paid for. */
export class Store extends Context.Service<Store, Effect.Success<typeof make>>()("gasless/Store") {
  /** In one file, which a restart keeps. */
  static layer = (filename: string) =>
    Layer.effect(Store)(make).pipe(Layer.provide(SqliteClient.layer({ filename })));
}
