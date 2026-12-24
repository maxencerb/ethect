import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Fiber, Redacted, Tracer } from "effect";
import { TestClock } from "effect/testing";
import { getAddress, hashTypedData } from "viem";
import type { Address, Hex } from "../../src/index.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { assertSealed, marker, observed } from "../harness/leaks.ts";
import * as Service from "../harness/safeService.ts";
import { type Account, alice, bob, carol, nobody } from "./owners.ts";

const safe = `0x${"5a".repeat(20)}` as Address.Address;
const contract = `0x${"c0".repeat(20)}` as Address.Address;
const owners = [alice.address, bob.address, carol.address, contract];
const zero = `0x${"00".repeat(20)}` as Address.Address;
const base = "https://api.safe.global/queue/api/v1/multisig-transactions";

const plain: Safe.Fields = {
  to: nobody,
  value: 2n ** 70n,
  data: "0xabcdef",
  operation: "call",
  safeTxGas: 0n,
  baseGas: 0n,
  gasPrice: 0n,
  gasToken: zero,
  refundReceiver: zero,
  nonce: 3,
};

/** A transaction that these owners signed, made with no node. */
const signedBy = Effect.fnUntraced(function* (
  accounts: ReadonlyArray<Account>,
  fields: Partial<Safe.Fields> = {},
  more: Partial<Safe.Transaction> = {},
) {
  const of = { safe, chainId: 1, fields: { ...plain, ...fields } };
  const { to, value, data, operation } = of.fields;
  const confirmations = yield* Effect.forEach(accounts, ({ address, viem }) =>
    Effect.map(
      Effect.promise(() => viem.signTypedData(Safe.typedData(of) as never) as Promise<Hex.Hex>),
      (signature) => ({ owner: address, signature }),
    ),
  );
  const transaction: Safe.Transaction = {
    ...of,
    safeTxHash: yield* Safe.hash(of),
    calls: [{ to, value, data, operation }],
    confirmations,
    since: 10n,
    ...more,
  };
  return transaction;
});

/** Runs an effect with the queue of a service that plays Safe's. */
const over =
  (service: ReturnType<typeof Service.make>, options?: SafeQueue.Options) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provide(SafeQueue.layer(options)), Effect.provide(service.layer));

const queue = SafeQueue.SafeQueue;
const getting = (transaction: Safe.Transaction) => queue.use((it) => it.get(transaction));
const paths = (service: ReturnType<typeof Service.make>) =>
  service.received.map(({ method, path }) => `${method} ${path}`);

/** Lets what waits on the clock go on, for longer than any wait of a queue. */
const patiently = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(effect);
    yield* TestClock.adjust("5 minutes");
    return yield* Fiber.join(fiber);
  });

describe("SafeQueue.layer", () => {
  it.effect("proposes a transaction to Safe's service", () =>
    Effect.gen(function* () {
      const service = Service.make(owners);
      const transaction = yield* signedBy([alice], {}, { note: "Rent" });
      yield* Safe.propose(transaction).pipe(
        over(service, {
          apiKey: Redacted.make("a-key"),
          origin: { name: "Test dapp", url: "https://example.com" },
        }),
      );
      expect(paths(service)).toEqual([`POST ${base}`]);
      const [{ body, headers }] = service.received as [Service.Received];
      expect(headers["authorization"]).toBe("Bearer a-key");
      expect(body).toEqual({
        chainId: 1,
        safe: getAddress(safe),
        to: getAddress(nobody),
        value: "1180591620717411303424",
        data: "0xabcdef",
        operation: 0,
        safeTxGas: "0",
        baseGas: "0",
        gasPrice: "0",
        gasToken: zero,
        refundReceiver: zero,
        nonce: "3",
        signatures: [transaction.confirmations[0]!.signature],
        notes: "Rent",
        originName: "Test dapp",
        originUrl: "https://example.com",
      });
      // the service hashed it by itself
      expect([...service.kept.keys()]).toEqual([transaction.safeTxHash]);
    }),
  );

  it.effect("reads it back as it was, and what the service says beside it", () =>
    Effect.gen(function* () {
      const service = Service.make(owners);
      const plainOne = yield* signedBy([alice], {
        to: zero,
        data: "0x",
        operation: "delegatecall",
      });
      const other = yield* signedBy([alice, bob], {}, { note: "Rent", origin: { name: "App" } });
      yield* Effect.gen(function* () {
        for (const transaction of [plainOne, other]) {
          yield* Safe.propose(transaction);
          const entry = yield* getting(transaction);
          expect(entry).toEqual({
            safe,
            chainId: 1,
            safeTxHash: transaction.safeTxHash,
            fields: transaction.fields,
            confirmations: transaction.confirmations,
            proposedBy: alice.address,
            proposedAt: DateTime.makeUnsafe("2026-12-24T09:30:00Z"),
            ...(transaction.note && { note: transaction.note }),
            ...(transaction.origin && { origin: transaction.origin }),
          });
        }
      }).pipe(over(service));
    }),
  );

  it.effect("adds the signatures it does not have, and only those", () =>
    Effect.gen(function* () {
      const service = Service.make(owners);
      const transaction = yield* signedBy([alice, bob, carol]);
      const [first, ...others] = transaction.confirmations as [
        Safe.Confirmation,
        ...Array<Safe.Confirmation>,
      ];
      yield* Effect.gen(function* () {
        yield* Safe.propose({ ...transaction, confirmations: [first] });
        yield* Safe.propose(transaction);
        const { safeTxHash } = transaction;
        expect(paths(service).slice(1)).toEqual([
          `POST ${base}`,
          `GET ${base}/${safeTxHash}`,
          `POST ${base}/${safeTxHash}/signatures`,
        ]);
        expect(service.received.at(-1)!.body).toEqual({
          signatures: others.map(({ signature }) => signature),
        });
        expect((yield* getting(transaction)).confirmations).toEqual(transaction.confirmations);
        const asked = service.received.length;
        yield* Safe.propose(transaction);
        expect(paths(service).slice(asked)).toEqual([`POST ${base}`, `GET ${base}/${safeTxHash}`]);
      }).pipe(over(service));
    }),
  );

  it.effect("writes and reads the signature of a contract as its address and its bytes", () =>
    Effect.gen(function* () {
      const service = Service.make(owners);
      const transaction = {
        ...(yield* signedBy([])),
        confirmations: [{ owner: contract, signature: "0xc0ffee" as Hex.Hex, contract: true }],
      };
      yield* Effect.gen(function* () {
        yield* Safe.propose(transaction);
        expect(service.received[0]!.body.signatures).toEqual([
          yield* Safe.pack(transaction.confirmations),
        ]);
        expect((yield* getting(transaction)).confirmations).toEqual(transaction.confirmations);
      }).pipe(over(service));
    }),
  );

  it.effect("reads every page of what waits", () =>
    Effect.gen(function* () {
      const service = Service.make(owners, { page: 2 });
      const nonces = [7, 3, 9, 4, 5];
      yield* Effect.gen(function* () {
        for (const nonce of nonces) yield* Safe.propose(yield* signedBy([alice], { nonce }));
        const asked = service.received.length;
        const entries = yield* queue.use((it) => it.waiting({ safe, chainId: 1 }));
        expect(entries.map(({ fields }) => fields.nonce)).toEqual([3, 4, 5, 7, 9]);
        const all = `${base}/queue?safes=${encodeURIComponent(`${getAddress(safe)}:1`)}&nonceOrder=asc&limit=100`;
        expect(paths(service).slice(asked).map(decodeURIComponent)).toEqual(
          [0, 2, 4].map((offset) => decodeURIComponent(`GET ${all}&offset=${offset}`)),
        );
        expect(yield* queue.use((it) => it.waiting({ safe, chainId: 10 }))).toEqual([]);
      }).pipe(over(service));
    }),
  );

  it.effect("does not cut a queue that goes on for ever", () =>
    Effect.gen(function* () {
      const [one] = [yield* signedBy([alice])];
      const page = { count: 1e9, next: "http://more", previous: null };
      const service = Service.make(owners, {
        before: ({ path }) =>
          path.includes("/queue?")
            ? new Response(
                JSON.stringify({ ...page, results: Array.from({ length: 100 }, () => said) }),
              )
            : undefined,
      });
      let said: unknown;
      yield* Safe.propose(one).pipe(over(service));
      said = [...service.kept.values()][0];
      const refused = yield* Effect.flip(
        queue.use((it) => it.waiting({ safe, chainId: 1 })).pipe(over(service)),
      );
      expect(refused).toMatchObject({ _tag: "SafeQueueError", reason: "Unreadable" });
    }),
  );

  it.effect("says what the service refused, and that it knows nothing of a hash", () =>
    Effect.gen(function* () {
      const service = Service.make([alice.address]);
      const long = yield* signedBy([alice], {}, { note: "a".repeat(201) });
      const tooLong = yield* Effect.flip(Safe.propose(long).pipe(over(service)));
      expect(tooLong).toMatchObject({ _tag: "SafeQueueError", reason: "Refused" });
      expect(tooLong.message).toContain("at most 200 characters");
      const notOwner = yield* Effect.flip(Safe.propose(yield* signedBy([bob])).pipe(over(service)));
      expect(notOwner).toMatchObject({ reason: "Refused" });
      expect(notOwner.message).toContain("is not an owner");
      expect(yield* Effect.flip(getting(long).pipe(over(service)))).toMatchObject({
        reason: "NotFound",
      });
    }),
  );

  it.effect("says that a key is wanted, or refused", () =>
    Effect.gen(function* () {
      const service = Service.make(owners, {
        before: () => new Response(JSON.stringify({ message: "No API key" }), { status: 401 }),
      });
      const transaction = yield* signedBy([alice]);
      const wanted = yield* Effect.flip(getting(transaction).pipe(over(service)));
      expect(wanted).toMatchObject({ _tag: "SafeQueueError", reason: "Unauthorized" });
      expect(wanted.message).toContain("wants an API key");
      const refused = yield* Effect.flip(
        getting(transaction).pipe(over(service, { apiKey: Redacted.make("old") })),
      );
      expect(refused.message).toContain("refuses this API key");
    }),
  );

  it.effect.each([
    ["https://api.safe.global/queue", true],
    ["https://api.5afe.dev/queue/", true],
    ["http://api.safe.global/queue", false],
    ["https://api.safe.global.example.com/queue", false],
    ["https://queue.example.com", false],
    ["http://localhost:8000", false],
  ] as const)("gives its key to Safe's own hosts alone: %s", ([url, given]) =>
    Effect.gen(function* () {
      const service = Service.make(owners);
      yield* Safe.propose(yield* signedBy([alice])).pipe(
        over(service, { url, apiKey: Redacted.make("a-key") }),
      );
      const [{ headers, path }] = service.received as [Service.Received];
      expect(headers["authorization"]).toBe(given ? "Bearer a-key" : undefined);
      expect(path).toBe(`${url.replace(/\/$/, "")}/api/v1/multisig-transactions`);
    }),
  );

  it.effect("tells the service nothing of the trace of a program", () =>
    Effect.gen(function* () {
      const service = Service.make(owners);
      yield* Safe.propose(yield* signedBy([alice])).pipe(Effect.withSpan("Test"), over(service));
      const names = Object.keys(service.received[0]!.headers);
      expect(names.filter((name) => name === "b3" || name.startsWith("trace"))).toEqual([]);
    }),
  );

  it.effect("asks again when it is away, and twice at most", () =>
    Effect.gen(function* () {
      const transaction = yield* signedBy([alice]);
      // the first post arrived, and its answer did not: the second one finds the transaction there
      const lost = Service.make(owners, {
        before: (_, index) =>
          index === 1 ? new Response("Bad gateway", { status: 502 }) : undefined,
      });
      yield* Effect.gen(function* () {
        yield* Safe.propose(transaction);
        yield* Safe.propose(transaction);
      }).pipe(patiently, over(lost));
      expect(lost.received.map(({ method }) => method)).toEqual(["POST", "POST", "POST", "GET"]);

      for (const nothing of ["nothing", "never"] as const) {
        const silent = Service.make(owners, { before: () => nothing });
        const refused = yield* Effect.flip(getting(transaction).pipe(patiently, over(silent)));
        expect(refused).toMatchObject({ _tag: "SafeQueueError", reason: "Unavailable" });
        expect(silent.received).toHaveLength(3);
      }
      const down = Service.make(owners, {
        before: () => new Response(JSON.stringify({ detail: "Safe unavailable" }), { status: 503 }),
      });
      const refused = yield* Effect.flip(getting(transaction).pipe(patiently, over(down)));
      expect(refused).toMatchObject({ reason: "Unavailable" });
      expect(refused.message).toContain("503: Safe unavailable");
    }),
  );

  it.effect("waits when the service says for how long, and says when it is too long", () =>
    Effect.gen(function* () {
      const transaction = yield* signedBy([alice]);
      const tooMany = (reset?: string) =>
        new Response("{}", {
          status: 429,
          ...(reset && { headers: { "x-ratelimit-reset": reset } }),
        });
      const busy = Service.make(owners, {
        before: (_, index) => (index < 2 ? tooMany("2") : undefined),
      });
      const posting = yield* Effect.forkChild(Safe.propose(transaction).pipe(over(busy)));
      yield* TestClock.adjust("2 seconds");
      expect(busy.received).toHaveLength(1);
      yield* TestClock.adjust("250 millis");
      expect(busy.received).toHaveLength(2);
      yield* TestClock.adjust("2250 millis");
      yield* Fiber.join(posting);

      const now = yield* DateTime.now;
      const long = Service.make(owners, { before: () => tooMany("3600") });
      const refused = yield* Effect.flip(getting(transaction).pipe(over(long)));
      expect(refused).toMatchObject({ _tag: "SafeQueueError", reason: "RateLimited" });
      expect(refused.retryAt).toEqual(DateTime.add(now, { hours: 1 }));
      expect(refused.message).toContain("with an API key");
      expect(long.received).toHaveLength(1);

      // it says that again and again, or does not say when
      const always = Service.make(owners, { before: () => tooMany("1") });
      yield* Effect.flip(getting(transaction).pipe(patiently, over(always)));
      expect(always.received).toHaveLength(4);
      const mute = Service.make(owners, { before: () => tooMany() });
      const unknown = yield* Effect.flip(getting(transaction).pipe(over(mute)));
      expect(unknown.retryAt).toBeUndefined();
    }),
  );

  it.effect.each([
    ["no JSON", () => new Response("<html>")],
    ["another shape", () => new Response(JSON.stringify({ ok: true }))],
  ] as const)("says that an answer cannot be read: %s", ([, before]) =>
    Effect.gen(function* () {
      const service = Service.make(owners, { before });
      const refused = yield* Effect.flip(getting(yield* signedBy([alice])).pipe(over(service)));
      expect(refused).toMatchObject({ _tag: "SafeQueueError", reason: "Unreadable" });
    }),
  );

  it.effect("writes its key and its secret URL nowhere", () =>
    Effect.gen(function* () {
      const transaction = yield* signedBy([alice]);
      const url = Redacted.make(`https://api.safe.global/${marker}`);
      const apiKey = Redacted.make(marker);
      // a service that says all it was asked, the way a debug page does
      const echo = (status: number) => (request: Service.Received) => {
        const detail = `${request.path} ${JSON.stringify(request.headers)}`;
        return new Response(JSON.stringify({ detail }), { status });
      };
      const answers = [
        ...[400, 401, 404, 422, 429, 503].map(echo),
        ({ path }: Service.Received) => new Response(`Cannot answer ${path}`, { status: 400 }),
        () => "nothing" as const,
      ];
      const get = Effect.asVoid(getting(transaction));
      const propose = Effect.asVoid(Safe.propose(transaction));
      const asked = [
        ...answers.flatMap((before) => [
          { before, one: get },
          { before, one: propose },
        ]),
        // an answer it cannot read, which the failure holds
        { before: echo(200), one: get },
      ];
      for (const options of [{ url }, { apiKey }, { url, apiKey }]) {
        for (const { before, one } of asked) {
          const service = Service.make(owners, { before });
          const seen = yield* observed(one.pipe(patiently, over(service, options)));
          expect(service.received.length).toBeGreaterThan(0);
          assertSealed(seen);
        }
      }
    }),
  );

  it.effect("names a public URL in its spans, as a program expects", () =>
    Effect.gen(function* () {
      const service = Service.make(owners);
      const names: Array<string> = [];
      const tracer = Tracer.make({
        span: (options) => {
          names.push(options.name);
          return new Tracer.NativeSpan(options);
        },
      });
      yield* Safe.propose(yield* signedBy([alice])).pipe(
        over(service),
        Effect.provideService(Tracer.Tracer, tracer),
      );
      expect(names.some((name) => name.includes("POST"))).toBe(true);
    }),
  );
});

describe("Safe.propose", () => {
  it.effect("gives the queue nothing that no owner signed", () =>
    Effect.gen(function* () {
      const service = Service.make(owners);
      const unsigned = yield* signedBy([]);
      expect(yield* Effect.flip(Safe.propose(unsigned).pipe(over(service)))).toMatchObject({
        _tag: "SafeError",
        reason: "NotEnough",
      });
      const [of] = (yield* signedBy([alice], { nonce: 9 })).confirmations;
      const wrong = { ...unsigned, confirmations: [of!] };
      expect(yield* Effect.flip(Safe.propose(wrong).pipe(over(service)))).toMatchObject({
        _tag: "SafeError",
        reason: "Signature",
      });
      expect(service.received).toEqual([]);
    }),
  );
});

describe("Safe.hash", () => {
  it.effect("is the hash of viem", () =>
    Effect.gen(function* () {
      const { fields } = yield* signedBy([], { operation: "delegatecall", safeTxGas: 5n });
      const of = { safe, chainId: 8453, fields };
      expect(yield* Safe.hash(of)).toBe(hashTypedData(Safe.typedData(of) as never));
    }),
  );

  it.effect("says what is no transaction", () =>
    Effect.gen(function* () {
      const wrong: ReadonlyArray<Partial<Safe.Fields>> = [
        { nonce: -1 },
        { nonce: 0.5 },
        { value: -1n },
        { value: 2n ** 256n },
        { data: "0xabc" },
        { data: "hello" as Hex.Hex },
        { to: "0x12" as Address.Address },
      ];
      for (const fields of wrong) {
        const refused = yield* Effect.flip(
          Safe.hash({ safe, chainId: 1, fields: { ...plain, ...fields } }),
        );
        expect(refused).toMatchObject({ _tag: "SafeError", reason: "Unreadable" });
      }
      expect(yield* Effect.flip(Safe.hash({ safe, chainId: 0.1, fields: plain }))).toMatchObject({
        reason: "Unreadable",
      });
    }),
  );
});
