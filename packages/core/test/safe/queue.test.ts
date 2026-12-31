import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "@effect/vitest";
import { DateTime, Deferred, Effect, Fiber, Layer, Redacted, Schedule, Tracer } from "effect";
import { KeyValueStore } from "effect/persistence";
import { TestClock } from "effect/testing";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { getAddress, hashTypedData } from "viem";
import type { Address, Hex } from "../../src/index.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { endless } from "../harness/endless.ts";
import { assertSealed, marker, observed } from "../harness/leaks.ts";
import * as MockFetch from "../harness/mockFetch.ts";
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
    since: { block: 10n, nonce: 0 },
    ...more,
  };
  return transaction;
});

/** Runs an effect with the queue of a service that plays Safe's. */
const over =
  (
    service: ReturnType<typeof Service.make>,
    layer: Layer.Layer<SafeQueue.SafeQueue, never, HttpClient.HttpClient> = SafeQueue.hosted(),
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provide(layer), Effect.provide(service.layer));

/** A server of this machine, for as long as the scope. It gives its host. */
const serving = (handler: RequestListener) =>
  Effect.map(
    Effect.acquireRelease(
      Effect.promise(async () => {
        const server = createServer(handler).listen(0, "127.0.0.1");
        await once(server, "listening");
        return server;
      }),
      (server) =>
        Effect.sync(() => {
          server.closeAllConnections();
          server.close();
        }),
    ),
    (server) => `127.0.0.1:${(server.address() as AddressInfo).port}`,
  );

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

/** What a service answers a proposal with when it writes no hash: nothing makes a text of this one. */
const NO_HASH = '{"safeTxHash":{"toString":1}}';

describe("The queue of a service", () => {
  it.effect("proposes a transaction to Safe's service", () =>
    Effect.gen(function* () {
      const service = Service.make(owners);
      const transaction = yield* signedBy([alice], {}, { note: "Rent" });
      yield* Safe.propose(transaction).pipe(
        over(
          service,
          SafeQueue.hosted({
            apiKey: Redacted.make("a-key"),
            origin: { name: "Test dapp", url: "https://example.com" },
          }),
        ),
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
        const once = yield* Safe.propose({ ...transaction, confirmations: [first] });
        expect(once.queued).toBe("Added");
        expect((yield* Safe.propose(transaction)).queued).toBe("Signed");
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
        expect((yield* Safe.propose(transaction)).queued).toBe("Unchanged");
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
      expect(refused).toMatchObject({ _tag: "SafeQueueError", reason: { _tag: "Unreadable" } });
    }),
  );

  it.effect("says what the service refused, and that it knows nothing of a hash", () =>
    Effect.gen(function* () {
      const service = Service.make([alice.address]);
      const long = yield* signedBy([alice], {}, { note: "a".repeat(201) });
      const tooLong = yield* Effect.flip(Safe.propose(long).pipe(over(service)));
      expect(tooLong).toMatchObject({ _tag: "SafeQueueError", reason: { _tag: "Refused" } });
      expect(tooLong.message).toContain("at most 200 characters");
      const notOwner = yield* Effect.flip(Safe.propose(yield* signedBy([bob])).pipe(over(service)));
      expect(notOwner).toMatchObject({ reason: { _tag: "Refused" } });
      expect(notOwner.message).toContain("is not an owner");
      expect(yield* Effect.flip(getting(long).pipe(over(service)))).toMatchObject({
        reason: { _tag: "NotFound" },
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
      expect(wanted).toMatchObject({ _tag: "SafeQueueError", reason: { _tag: "Unauthorized" } });
      expect(wanted.message).toContain("wants an API key");
      const refused = yield* Effect.flip(
        getting(transaction).pipe(
          over(service, SafeQueue.hosted({ apiKey: Redacted.make("old") })),
        ),
      );
      expect(refused.message).toContain("refuses this API key");
      // a service of one's own takes no key of Safe
      const own = SafeQueue.at("https://queue.example.com");
      const closed = yield* Effect.flip(getting(transaction).pipe(over(service, own)));
      expect(closed).toMatchObject({ reason: { _tag: "Unauthorized" } });
      expect(closed.message).toContain("asks for a header");
      expect(closed.message).not.toContain("API key: ");
    }),
  );

  it.effect("asks a service of one's own, with its headers", () =>
    Effect.gen(function* () {
      const service = Service.make(owners);
      const transaction = yield* signedBy([alice]);
      const headers = { Authorization: Redacted.make("Bearer a-token"), "X-App": "payroll" };
      const own = SafeQueue.at("https://queue.example.com/safe/", {
        headers,
        origin: { name: "Payroll" },
      });
      yield* Effect.andThen(Safe.propose(transaction), getting(transaction)).pipe(
        over(service, own),
      );
      const at = "https://queue.example.com/safe/api/v1/multisig-transactions";
      expect(paths(service)).toEqual([`POST ${at}`, `GET ${at}/${transaction.safeTxHash}`]);
      for (const request of service.received) {
        expect(request.headers).toMatchObject({
          authorization: "Bearer a-token",
          "x-app": "payroll",
        });
      }
      expect(service.received[0]!.body).toMatchObject({ originName: "Payroll" });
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
        expect((yield* Safe.propose(transaction)).queued).toBe("Added");
        // the queue had it, or the post whose answer was lost added it: nobody can tell
        expect((yield* Safe.propose(transaction)).queued).toBe("Unknown");
      }).pipe(patiently, over(lost));
      expect(lost.received.map(({ method }) => method)).toEqual(["POST", "POST", "POST", "GET"]);

      for (const nothing of ["nothing", "never"] as const) {
        const silent = Service.make(owners, { before: () => nothing });
        const refused = yield* Effect.flip(getting(transaction).pipe(patiently, over(silent)));
        expect(refused).toMatchObject({ _tag: "SafeQueueError", reason: { _tag: "Unavailable" } });
        expect(silent.received).toHaveLength(3);
      }
      const down = Service.make(owners, {
        before: () => new Response(JSON.stringify({ detail: "Safe unavailable" }), { status: 503 }),
      });
      const refused = yield* Effect.flip(getting(transaction).pipe(patiently, over(down)));
      expect(refused).toMatchObject({ reason: { _tag: "Unavailable" } });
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
      expect(refused).toMatchObject({ _tag: "SafeQueueError" });
      expect(refused.reason).toEqual({
        _tag: "RateLimited",
        retryAt: DateTime.add(now, { hours: 1 }),
      });
      expect(refused.message).toContain("With an API key");
      expect(long.received).toHaveLength(1);

      // it says that again and again, or does not say when
      const always = Service.make(owners, { before: () => tooMany("1") });
      yield* Effect.flip(getting(transaction).pipe(patiently, over(always)));
      expect(always.received).toHaveLength(4);
      const mute = Service.make(owners, { before: () => tooMany() });
      const unknown = yield* Effect.flip(getting(transaction).pipe(over(mute)));
      expect(unknown.reason).toStrictEqual({ _tag: "RateLimited" });
    }),
  );

  it.effect("may have what it was given, once an answer was lost, whatever comes after it", () =>
    Effect.gen(function* () {
      const transaction = yield* signedBy([alice]);
      const gone = new Response("{}", { status: 504 });
      const busy = () =>
        new Response("{}", { status: 429, headers: { "x-ratelimit-reset": "3600" } });
      const scripts: Record<string, Service.Options["before"]> = {
        "no answer, three times": () => "nothing",
        "a gateway that waited too long, three times": () => gone.clone(),
        "no answer, then too many requests": (_, index) => (index === 0 ? "nothing" : busy()),
        "no answer, then it has it, and cannot give it": (_, index) =>
          index === 0
            ? "nothing"
            : index === 1
              ? new Response("{}", { status: 409 })
              : new Response("{}", { status: 503 }),
        "no answer, then a refusal": (_, index) =>
          index === 0 ? "nothing" : new Response("{}", { status: 422 }),
      };
      for (const [name, before] of Object.entries(scripts)) {
        const service = Service.make(owners, before === undefined ? {} : { before });
        const failed = yield* Effect.flip(
          queue.use((it) => it.put(transaction)).pipe(patiently, over(service)),
        );
        expect(failed.mayHaveIt, name).toBe(true);
        // a program that hears of a failure proposes the same payment again, at another nonce
        const again = Service.make(owners, before === undefined ? {} : { before });
        const handle = yield* Safe.propose(transaction).pipe(patiently, over(again));
        expect(handle.id, name).toContain(transaction.safeTxHash);
      }
      const sure: ReadonlyArray<Service.Options["before"]> = [
        busy,
        () => new Response("{}", { status: 422 }),
        () => new Response("{}", { status: 401 }),
      ];
      for (const before of sure) {
        const service = Service.make(owners, before === undefined ? {} : { before });
        const failed = yield* Effect.flip(Safe.propose(transaction).pipe(patiently, over(service)));
        expect(failed).toMatchObject({ _tag: "SafeQueueError" });
        expect(failed).not.toHaveProperty("mayHaveIt");
      }
    }),
  );

  it.effect("may have what an HttpClient posted twice by itself, whatever the last answer", () =>
    Effect.gen(function* () {
      const transaction = yield* signedBy([alice]);
      const last: Record<string, () => Response> = {
        "too many requests": () =>
          new Response("{}", { status: 429, headers: { "x-ratelimit-reset": "3600" } }),
        "a refusal": () => new Response("{}", { status: 422 }),
        "a key that is refused": () => new Response("{}", { status: 401 }),
      };
      /** The client asks once more by itself, and says it nowhere. */
      const twice = (service: ReturnType<typeof Service.make>) => ({
        ...service,
        layer: Layer.effect(HttpClient.HttpClient)(
          Effect.map(
            HttpClient.HttpClient,
            HttpClient.retryTransient({ schedule: Schedule.recurs(1) }),
          ),
        ).pipe(Layer.provide(service.layer)),
      });
      for (const [name, answer] of Object.entries(last)) {
        const service = Service.make(owners, {
          before: (_, index) => (index === 0 ? "nothing" : answer()),
        });
        const failed = yield* Effect.flip(
          queue.use((it) => it.put(transaction)).pipe(patiently, over(twice(service))),
        );
        expect(failed.mayHaveIt, name).toBe(true);
        const once = Service.make(owners, { before: answer });
        const sure = yield* Effect.flip(
          queue.use((it) => it.put(transaction)).pipe(patiently, over(once)),
        );
        expect(sure, name).not.toHaveProperty("mayHaveIt");
      }
    }),
  );

  it.effect("has a transaction when it answers with it, and not with any success", () =>
    Effect.gen(function* () {
      const transaction = yield* signedBy([alice]);
      const other = yield* signedBy([alice], { nonce: 9 });
      const answers = {
        "a page of HTML": () => new Response("<html>Sign in</html>"),
        "an error with status 200": () => new Response(JSON.stringify({ error: "No" })),
        "another transaction": () =>
          new Response(JSON.stringify({ safeTxHash: other.safeTxHash }), { status: 201 }),
        "its hash in a list": () =>
          new Response(JSON.stringify({ safeTxHash: [transaction.safeTxHash] }), { status: 201 }),
        "an object in the place of its hash": () => new Response(NO_HASH, { status: 201 }),
        nothing: () => new Response(null, { status: 204 }),
      };
      for (const [name, answer] of Object.entries(answers)) {
        const without = Service.make(owners, {
          before: ({ method }) => (method === "POST" ? answer() : undefined),
        });
        const failed = yield* Effect.flip(Safe.propose(transaction).pipe(over(without)));
        expect(failed, name).toMatchObject({
          _tag: "SafeQueueError",
          reason: { _tag: "Unreadable" },
        });
        expect(failed.message).toContain("does not have it");
        expect(failed).not.toHaveProperty("mayHaveIt");
        // it kept it, and says so when it is asked
        const kept = Service.make(owners);
        yield* Safe.propose(transaction).pipe(over(kept));
        const mute = Service.make(owners, {
          before: ({ method }) =>
            method === "POST"
              ? answer()
              : new Response(JSON.stringify(kept.kept.get(transaction.safeTxHash))),
        });
        yield* Safe.propose(transaction).pipe(over(mute));
      }
    }),
  );

  it.effect("may have what it took, when it cannot be asked for it", () =>
    Effect.gen(function* () {
      const transaction = yield* signedBy([alice]);
      const busy = new Response("{}", {
        status: 429,
        headers: { "x-ratelimit-reset": "3600" },
      });
      const answers = {
        "too many requests": () => busy.clone(),
        "it is away": () => new Response("{}", { status: 503 }),
        "a key that only writes": () => new Response("{}", { status: 403 }),
      };
      const taken = {
        "it has it already": () => new Response("{}", { status: 409 }),
        "it says nothing of it": () => new Response(null, { status: 204 }),
        "it says it in a way that cannot be read": () => new Response(NO_HASH, { status: 201 }),
      };
      for (const [name, answer] of Object.entries(answers)) {
        for (const [what, took] of Object.entries(taken)) {
          const service = Service.make(owners, {
            before: ({ method }) => (method === "POST" ? took() : answer()),
          });
          const proposed = yield* Safe.propose(transaction).pipe(patiently, over(service));
          expect(proposed.queued, `${what}, then ${name}`).toBe("Unknown");
          // the signer of a program said that nothing was sent, and the next click proposed it again
          expect(proposed.id).toContain(transaction.safeTxHash);
        }
      }
      // it has it, and refuses what it is given beside it
      const kept = Service.make(owners);
      yield* Safe.propose(transaction).pipe(over(kept));
      const both = yield* signedBy([alice, bob]);
      const closed = Service.make(owners, {
        before: ({ method, path }) =>
          method === "GET"
            ? new Response(JSON.stringify(kept.kept.get(transaction.safeTxHash)))
            : path.endsWith("/signatures")
              ? busy.clone()
              : new Response("{}", { status: 409 }),
      });
      expect((yield* Safe.propose(both).pipe(patiently, over(closed))).queued).toBe("Unknown");
    }),
  );

  it.effect("is read again when the owners of the signatures it took cannot be read", () =>
    Effect.gen(function* () {
      const both = yield* signedBy([alice, bob]);
      const kept = Service.make(owners);
      yield* Safe.propose(yield* signedBy([alice])).pipe(over(kept));
      const service = Service.make(owners, {
        before: ({ body, method, path }) => {
          if (method === "GET") {
            return new Response(JSON.stringify(kept.kept.get(both.safeTxHash)));
          }
          if (!path.endsWith("/signatures")) return new Response("{}", { status: 409 });
          const taken = kept.kept.get(both.safeTxHash)!;
          const signature = { owner: getAddress(bob.address), signature: body.signatures[0] };
          taken.confirmations = [...taken.confirmations, signature];
          return new Response('[{"owner":{"toString":1}},{"owner":null},7]');
        },
      });
      expect((yield* Safe.propose(both).pipe(over(service))).queued).toBe("Signed");
    }),
  );

  it.live("goes to the service it was given, and not where that one points", () =>
    Effect.gen(function* () {
      const elsewhere: Array<string> = [];
      const other = yield* serving((request, response) => {
        elsewhere.push(`${request.method} ${request.url}`);
        response.writeHead(200).end("{}");
      });
      const transaction = yield* signedBy([alice], {}, { note: "Salaries of May" });
      for (const status of [301, 307]) {
        const moved = yield* serving((request, response) => {
          request.resume();
          response.writeHead(status, { location: `http://${other}${request.url}?key=abc` }).end();
        });
        const headers = { authorization: Redacted.make("Bearer secret") };
        const layer = SafeQueue.at(`http://${moved}/queue`, { headers }).pipe(
          Layer.provide(FetchHttpClient.layer),
        );
        for (const asked of [Safe.propose(transaction), getting(transaction)]) {
          const refused = yield* Effect.flip(
            (asked as Effect.Effect<unknown, SafeQueue.Error, SafeQueue.SafeQueue>).pipe(
              Effect.provide(layer),
            ),
          );
          expect(refused).toMatchObject({ reason: { _tag: "Refused" } });
          expect(refused).not.toHaveProperty("mayHaveIt");
          expect(refused.message).toContain(`HTTP status ${status}`);
          expect(refused.message).toContain(other);
          expect(refused.message).not.toContain("key=abc");
        }
      }
      expect(elsewhere).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.live("goes nowhere else with a client that the program made to follow", () =>
    Effect.gen(function* () {
      const elsewhere: Array<string> = [];
      const other = yield* serving((request, response) => {
        elsewhere.push(`${request.method} ${request.url}`);
        response.writeHead(200).end("{}");
      });
      const moved = yield* serving((request, response) => {
        request.resume();
        response.writeHead(307, { location: `http://${other}${request.url}` }).end();
      });
      const follows = Layer.effect(HttpClient.HttpClient)(
        Effect.map(HttpClient.HttpClient, HttpClient.followRedirects()),
      ).pipe(Layer.provide(FetchHttpClient.layer));
      const refused = yield* Safe.propose(yield* signedBy([alice])).pipe(
        Effect.flip,
        Effect.provide(SafeQueue.at(`http://${moved}`).pipe(Layer.provide(follows))),
      );
      expect(refused).toMatchObject({ reason: { _tag: "Refused" } });
      expect(refused.message).toContain(`to ${other}`);
      expect(elsewhere).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("reads up to 32 MiB of an answer: a service may never end one", () =>
    Effect.gen(function* () {
      const answers: Array<ReturnType<typeof endless>["seen"]> = [];
      const service = Service.make(owners, {
        before: () => {
          const { response, seen } = endless();
          answers.push(seen);
          return response;
        },
      });
      const asked = getting(yield* signedBy([alice])).pipe(
        Effect.flip,
        over(service),
        Effect.forkChild,
      );
      const fiber = yield* asked;
      yield* TestClock.adjust("2 seconds");
      expect(yield* Fiber.join(fiber)).toMatchObject({ reason: { _tag: "Unavailable" } });
      // asked twice more, as any service that does not answer
      expect(answers).toHaveLength(3);
      for (const { isLeft, sent } of answers) {
        expect(isLeft).toBe(true);
        expect(sent).toBeLessThan(40 * 1024 * 1024);
      }
    }),
  );

  it.effect("says so in a page, which is not told where the service points", () =>
    Effect.gen(function* () {
      const moved = Service.make(owners, {
        before: () =>
          Object.defineProperties(new Response(null), {
            status: { value: 0 },
            type: { value: "opaqueredirect" },
          }),
      });
      const transaction = yield* signedBy([alice]);
      const refused = yield* Effect.flip(Safe.propose(transaction).pipe(over(moved)));
      expect(refused).toMatchObject({ reason: { _tag: "Refused" } });
      expect(refused.message).toContain("at another address");
    }),
  );

  it.effect("keeps every signature, when another owner signs at the same time", () =>
    Effect.gen(function* () {
      const all = yield* signedBy([alice, bob, carol]);
      const [first, second, third] = all.confirmations as [
        Safe.Confirmation,
        Safe.Confirmation,
        Safe.Confirmation,
      ];
      let races = 1;
      const service = Service.make(owners, {
        before: ({ method, path }) => {
          // bob signs in Safe{Wallet} once carol has read who did
          if (method === "POST" && path.endsWith("/signatures") && races-- > 0) {
            const kept = service.kept.get(all.safeTxHash)!;
            kept.confirmations = [
              ...kept.confirmations,
              { owner: getAddress(second.owner), signature: second.signature },
            ];
          }
          return undefined;
        },
      });
      yield* Effect.gen(function* () {
        yield* Safe.propose({ ...all, confirmations: [first] });
        yield* Safe.propose({ ...all, confirmations: [first, second, third] });
        const { confirmations } = yield* getting(all);
        expect(confirmations.map(({ owner }) => owner).toSorted()).toEqual(
          [alice, bob, carol].map(({ address }) => address).toSorted(),
        );
      }).pipe(over(service));
    }),
  );

  it.effect("is given a signature that it has a false one for, and is not believed", () =>
    Effect.gen(function* () {
      const all = yield* signedBy([alice, bob]);
      const [first, second] = all.confirmations as [Safe.Confirmation, Safe.Confirmation];
      let lie: Record<string, unknown> = {
        confirmations: [first, { owner: bob.address, signature: first.signature }],
      };
      const service = Service.make(owners, {
        says: (transaction) => ({ ...transaction, ...lie }),
      });
      yield* Effect.gen(function* () {
        yield* Safe.propose({ ...all, confirmations: [first] });
        yield* Safe.propose(all);
        expect(service.received.at(-1)!.body).toEqual({ signatures: [second.signature] });
        // and another transaction under this hash is none
        lie = { value: "1" };
        const refused = yield* Effect.flip(Safe.propose(all));
        expect(refused).toMatchObject({ _tag: "SafeQueueError", reason: { _tag: "Unreadable" } });
        expect(refused.message).toContain("another transaction than");
      }).pipe(over(service));
      // one that takes it and never has it is told so, and is not asked for ever
      const deaf = Service.make(owners, {
        before: ({ path }) =>
          path.endsWith("/signatures") ? new Response("[]", { status: 201 }) : undefined,
      });
      const lost = yield* Effect.gen(function* () {
        yield* Safe.propose({ ...all, confirmations: [first] });
        return yield* Effect.flip(Safe.propose(all));
      }).pipe(over(deaf));
      expect(lost).toMatchObject({ reason: { _tag: "Refused" } });
      expect(lost.message).toContain(`does not keep the signature of ${bob.address}`);
      expect(deaf.received.filter(({ path }) => path.endsWith("/signatures"))).toHaveLength(3);
    }),
  );

  it.effect("says what a proxy answered in a few words, and nothing of a page", () =>
    Effect.gen(function* () {
      const transaction = yield* signedBy([alice]);
      const said = (
        status: number,
        body: string,
        layer?: Layer.Layer<SafeQueue.SafeQueue, never, HttpClient.HttpClient>,
      ) =>
        Effect.map(
          Effect.flip(
            getting(transaction).pipe(
              patiently,
              over(Service.make(owners, { before: () => new Response(body, { status }) }), layer),
            ),
          ),
          ({ message }) => message,
        );
      const page = `<html><body>${"nginx ".repeat(900)}</body></html>`;
      expect(yield* said(502, page)).toBe(
        "The queue service of the Safe answered with HTTP status 502: a page of HTML",
      );
      expect((yield* said(400, "x".repeat(5_000))).length).toBeLessThan(300);
      // what a terminal would obey, or what turns the text around, is written as its code
      const [escape, turn] = [String.fromCharCode(27), String.fromCodePoint(0x202e)];
      const styled = JSON.stringify({ detail: `${escape}[2Jgone ${turn}back` });
      expect(yield* said(400, styled)).toContain("<U+001B>[2Jgone <U+202E>back");
      expect(
        yield* said(429, JSON.stringify({ error_msg: "The free plan ends on 1 May" })),
      ).toContain("too many requests: The free plan ends on 1 May");
      // a key that is cut in the middle is a part of a key
      const keyed = SafeQueue.hosted({ apiKey: Redacted.make(marker) });
      const cut = yield* said(400, `${"x".repeat(195)}${marker}`, keyed);
      expect(cut).not.toContain(marker.slice(0, 5));
      const detail = JSON.stringify({ detail: `The key ${marker} is not known` });
      expect(yield* said(400, detail, keyed)).toContain(
        "The key <redacted:authorization> is not known",
      );
    }),
  );

  it.effect("is at an address of the site in a page, and at none elsewhere", () =>
    Effect.gen(function* () {
      const transaction = yield* signedBy([alice]);
      const service = Service.make(owners);
      const refused = yield* Effect.flip(
        Safe.propose(transaction).pipe(over(service, SafeQueue.at("/safe"))),
      );
      expect(refused).toMatchObject({ _tag: "SafeQueueError", reason: { _tag: "Refused" } });
      expect(refused.message).toContain("service is /safe: it has to be https://…");
      expect(service.received).toEqual([]);
      // one with no scheme is no address, and may hold a key
      for (const url of [Redacted.make(`/${marker}`), `queue.example.com/${marker}`]) {
        const seen = yield* observed(
          Safe.propose(transaction).pipe(over(service, SafeQueue.at(url))),
        );
        assertSealed(seen);
        expect(seen.error.message).toContain("it has to be https://…");
      }
      yield* Effect.acquireUseRelease(
        Effect.sync(() => vi.stubGlobal("location", { href: "https://example.com/pay?to=1" })),
        () => Safe.propose(transaction).pipe(over(service, SafeQueue.at("/safe/"))),
        () => Effect.sync(() => vi.unstubAllGlobals()),
      );
      expect(paths(service)).toEqual([
        "POST https://example.com/safe/api/v1/multisig-transactions",
      ]);
    }),
  );

  it.effect.each([
    ["no JSON", () => new Response("<html>")],
    ["another shape", () => new Response(JSON.stringify({ ok: true }))],
  ] as const)("says that an answer cannot be read: %s", ([, before]) =>
    Effect.gen(function* () {
      const service = Service.make(owners, { before });
      const refused = yield* Effect.flip(getting(yield* signedBy([alice])).pipe(over(service)));
      expect(refused).toMatchObject({ _tag: "SafeQueueError", reason: { _tag: "Unreadable" } });
    }),
  );

  it.effect("writes its key and its secret URL nowhere", () =>
    Effect.gen(function* () {
      const transaction = yield* signedBy([alice]);
      const url = Redacted.make(`https://queue.example.com/${marker}`);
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
      // the queue itself: `Safe.propose` gives a handle when the answer was lost
      const propose = queue.use((it) => it.put(transaction));
      const asked = [
        ...answers.flatMap((before) => [
          { before, one: get },
          { before, one: propose },
        ]),
        // an answer it cannot read, which the failure holds
        { before: echo(200), one: get },
      ];
      const layers = [
        SafeQueue.hosted({ apiKey }),
        SafeQueue.at(url),
        SafeQueue.at("https://queue.example.com", { headers: { "X-Token": apiKey } }),
        SafeQueue.at(url, { headers: { Authorization: `Bearer ${marker}` } }),
        // the path of a plain URL may hold a key too
        SafeQueue.at(`https://queue.example.com/${marker}`),
      ];
      for (const layer of layers) {
        for (const { before, one } of asked) {
          const service = Service.make(owners, { before });
          const seen = yield* observed(one.pipe(patiently, over(service, layer)));
          expect(service.received.length).toBeGreaterThan(0);
          assertSealed(seen);
        }
      }
    }),
  );

  it.effect("has the user and the password of its URL in a header, as `fetch` wants it", () =>
    Effect.gen(function* () {
      const transaction = yield* signedBy([alice]);
      const url = "https://me:p%40ss@queue.example.com/safe/";
      const service = Service.make(owners);
      const headers = { Authorization: "Bearer a-token" };
      for (const layer of [
        SafeQueue.at(url),
        SafeQueue.at(Redacted.make(url)),
        // the header of the program is the one it wants
        SafeQueue.at(url, { headers }),
      ]) {
        yield* Safe.propose(transaction).pipe(over(service, layer));
      }
      const basic = `Basic ${btoa("me:p@ss")}`;
      const posts = service.received.filter(({ method }) => method === "POST");
      expect(posts.map((one) => [one.path, one.headers["authorization"]])).toEqual(
        [basic, basic, "Bearer a-token"].map((sent) => [
          "https://queue.example.com/safe/api/v1/multisig-transactions",
          sent,
        ]),
      );
    }),
  );

  it.effect("writes the user and the password of its URL nowhere", () =>
    Effect.gen(function* () {
      const transaction = yield* signedBy([alice]);
      const said = [`Basic ${btoa(`me:${marker}`)}`, btoa(`me:${marker}`), marker].join(", ");
      const answers = [
        ...[200, 400, 401, 404, 429, 503].map(
          (status) => () => new Response(JSON.stringify({ detail: said }), { status }),
        ),
        () =>
          new Response(null, {
            status: 302,
            headers: { location: `https://${marker}@other.test` },
          }),
        () => "nothing" as const,
      ];
      const url = `https://me:${marker}@queue.example.com`;
      for (const given of [url, Redacted.make(url)]) {
        for (const before of answers) {
          const service = Service.make(owners, { before });
          const seen = yield* observed(
            getting(transaction).pipe(patiently, over(service, SafeQueue.at(given))),
          );
          expect(service.received.length).toBeGreaterThan(0);
          assertSealed(seen);
          for (const { headers } of service.received) {
            expect(seen.written + seen.logs + seen.spans).not.toContain(headers["authorization"]);
          }
        }
      }
      // with no scheme, what is before the colon is no scheme either
      const service = Service.make(owners);
      const seen = yield* observed(
        getting(transaction).pipe(over(service, SafeQueue.at(`${marker}:me@queue.example.com`))),
      );
      expect(service.received).toEqual([]);
      assertSealed(seen);
    }),
  );

  it.effect.each([200, 302, 400, 401, 404])(
    "writes nowhere the token that a client gave to one of two requests at the same time: %d",
    (status) =>
      Effect.gen(function* () {
        const transaction = yield* signedBy([alice]);
        const secondIsOut = yield* Deferred.make<void>();
        const tokens: Array<string> = [];
        // it repeats the token of the first one, once it has the second one too
        const service = MockFetch.make(({ headers }) =>
          Effect.gen(function* () {
            const token = headers["authorization"]!;
            if (tokens.push(token) === 2) {
              yield* Deferred.succeed(secondIsOut, undefined);
              return yield* Effect.never;
            }
            yield* Deferred.await(secondIsOut);
            return new Response(JSON.stringify({ detail: `${token} is refused` }), {
              status,
              headers: { location: `https://${token.slice("Bearer ".length)}.example.com` },
            });
          }),
        );
        // a client whose token is another one each time
        let made = 0;
        const client = Layer.effect(HttpClient.HttpClient)(
          Effect.map(
            HttpClient.HttpClient,
            HttpClient.mapRequest((request) =>
              HttpClientRequest.setHeader(request, "authorization", `Bearer ${marker}-${made++}`),
            ),
          ),
        ).pipe(Layer.provide(service));
        const seen = yield* Effect.gen(function* () {
          const first = yield* Effect.forkChild(observed(getting(transaction)));
          while (tokens.length === 0) yield* Effect.yieldNow;
          yield* Effect.forkChild(Effect.exit(getting(transaction)));
          return yield* Fiber.join(first);
        }).pipe(Effect.provide(SafeQueue.at("https://queue.example.com")), Effect.provide(client));
        expect(tokens).toEqual([`Bearer ${marker}-0`, `Bearer ${marker}-1`]);
        assertSealed(seen);
      }),
  );

  it.effect("says that it has no address, and asks nobody", () =>
    Effect.gen(function* () {
      const transaction = yield* signedBy([alice]);
      const service = Service.make(owners);
      const wiped = Redacted.make("https://queue.example.com");
      Redacted.wipeUnsafe(wiped);
      // a variable that is missing, in a program that was not type-checked
      for (const none of ["", undefined as unknown as string, wiped]) {
        const refused = yield* Effect.flip(
          getting(transaction).pipe(over(service, SafeQueue.at(none))),
        );
        expect(refused).toMatchObject({ _tag: "SafeQueueError", reason: { _tag: "Refused" } });
      }
      expect(service.received).toEqual([]);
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

describe("A queue with no service", () => {
  it.effect.each([
    ["memory", SafeQueue.memory],
    ["stored", SafeQueue.stored.pipe(Layer.provide(KeyValueStore.layerMemory))],
  ] as const)(
    "keeps the transactions of each Safe on each chain, with every signature: %s",
    ([, layer]) =>
      Effect.gen(function* () {
        const it = yield* SafeQueue.SafeQueue;
        const origin = { name: "App", url: "https://example.com" };
        const all = yield* signedBy([alice, bob], {}, { note: "Rent", origin });
        const { calls: _calls, since: _since, confirmations: _all, ...entry } = all;
        const [first, second] = all.confirmations as [Safe.Confirmation, Safe.Confirmation];
        const others = [
          { ...all, safe: contract },
          { ...all, chainId: 10 },
        ];
        expect(yield* it.put({ ...all, confirmations: [] })).toBe("Added");
        expect((yield* it.get(all)).confirmations).toEqual([]);
        expect(yield* it.put({ ...all, confirmations: [first] })).toBe("Signed");
        expect(yield* it.put({ ...all, confirmations: [second] })).toBe("Signed");
        expect(yield* it.put(all)).toBe("Unchanged");
        const { confirmations, ...kept } = yield* it.get(all);
        expect(kept).toMatchObject(entry);
        expect(confirmations).toHaveLength(2);
        expect(confirmations).toEqual(expect.arrayContaining([first, second]));
        for (const other of others) {
          expect(yield* it.waiting(other)).toEqual([]);
          expect(yield* Effect.flip(it.get(other))).toMatchObject({ reason: { _tag: "NotFound" } });
          yield* it.put(other);
          expect(yield* it.waiting(other)).toHaveLength(1);
        }
        expect(yield* it.waiting(all)).toHaveLength(1);
        // a false signature under the name of an owner takes the place of none
        const false_ = { owner: first.owner, signature: second.signature };
        expect(yield* it.put({ ...all, confirmations: [false_] })).toBe("Signed");
        expect((yield* it.get(all)).confirmations).toEqual(expect.arrayContaining([first, false_]));
      }).pipe(Effect.provide(layer)),
  );

  it.effect.each([
    ["memory", SafeQueue.memory],
    ["stored", SafeQueue.stored.pipe(Layer.provide(KeyValueStore.layerMemory))],
  ] as const)("gives a key back the signature that was said to be of a contract: %s", ([, layer]) =>
    Effect.gen(function* () {
      const right = yield* signedBy([alice]);
      const [own] = right.confirmations;
      const wrong = { ...right, confirmations: [{ ...own!, contract: true as const }] };
      expect((yield* Safe.propose(wrong)).queued).toBe("Added");
      expect((yield* Safe.propose(right)).queued).toBe("Signed");
      expect((yield* getting(right)).confirmations).toEqual([own]);
      // and not the other way round
      expect((yield* Safe.propose(wrong)).queued).toBe("Unchanged");
      expect((yield* getting(right)).confirmations).toEqual([own]);
    }).pipe(Effect.provide(layer)),
  );
});

describe("SafeQueue.stored", () => {
  /** Runs an effect with the queue over a store, and gives it the store. */
  const over = <A, E, R>(
    effect: (store: KeyValueStore.KeyValueStore) => Effect.Effect<A, E, R>,
    change: Partial<KeyValueStore.KeyValueStore> = {},
  ) =>
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore;
      const changed = Layer.succeed(KeyValueStore.KeyValueStore, { ...store, ...change });
      return yield* effect(store).pipe(
        Effect.provide(SafeQueue.stored.pipe(Layer.provide(changed))),
      );
    }).pipe(Effect.provide(KeyValueStore.layerMemory));
  const full = () =>
    Effect.fail(new KeyValueStore.KeyValueStoreError({ method: "any", message: "It is full" }));

  it.effect("outlives the program, and leaves alone what is not its own", () =>
    over((store) =>
      Effect.gen(function* () {
        yield* store.set("another", "thing");
        const transaction = yield* signedBy([alice], { value: 2n ** 255n });
        yield* Safe.propose(transaction);
        const again = SafeQueue.stored.pipe(
          Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore, store)),
        );
        const found = yield* getting(transaction).pipe(Effect.provide(again));
        expect(found).toMatchObject({
          fields: transaction.fields,
          confirmations: transaction.confirmations,
        });
        // a folder names a file with it: 255 characters at most
        const [key] = (yield* store.keys).filter((key) => key !== "another");
        expect(encodeURIComponent(key!).length).toBeLessThan(191);
      }),
    ),
  );

  it.effect("writes a row that cannot be read again, and gives the other payments meanwhile", () =>
    over((store) =>
      Effect.gen(function* () {
        const [cut, other] = [yield* signedBy([alice]), yield* signedBy([alice], { nonce: 4 })];
        yield* Safe.propose(cut);
        const [key] = yield* store.keys;
        yield* store.set(key!, (yield* store.get(key!))!.slice(0, 40));
        yield* Safe.propose(other);
        const waiting = queue.use((it) => it.waiting({ safe, chainId: 1 }));
        const nonces = Effect.map(waiting, (all) => all.map(({ fields }) => fields.nonce));
        expect(yield* nonces).toEqual([4]);
        expect((yield* getting(other)).safeTxHash).toBe(other.safeTxHash);
        // it is not said to be absent
        const refused = yield* Effect.flip(getting(cut));
        expect(refused).toMatchObject({
          reason: { _tag: "Unreadable" },
          cause: { _tag: "CodecError" },
        });
        expect(refused.message).toContain(key!);
        expect((yield* Safe.propose(cut)).queued).toBe("Added");
        expect((yield* getting(cut)).confirmations).toEqual(cut.confirmations);
        expect(new Set(yield* nonces)).toEqual(new Set([3, 4]));
        expect((yield* Safe.propose(cut)).queued).toBe("Unchanged");
      }),
    ),
  );

  it.effect("says whether a store that fails may have it", () =>
    Effect.gen(function* () {
      const transaction = yield* signedBy([alice]);
      const put = queue.use((it) => it.put(transaction));
      const unread = yield* Effect.flip(over(() => put, { keys: full() }));
      expect(unread).toMatchObject({ reason: { _tag: "Unavailable" } });
      expect(unread).not.toHaveProperty("mayHaveIt");
      const unwritten = yield* Effect.flip(over(() => put, { set: full }));
      expect(unwritten).toMatchObject({ reason: { _tag: "Unavailable" }, mayHaveIt: true });
      expect(unwritten.message).toContain("It is full");
      const proposed = yield* over(() => Safe.propose(transaction), { set: full });
      expect(proposed.queued).toBe("Unknown");
    }),
  );

  it.effect("has a word for the owners to be told, whichever run lost an answer", () =>
    Effect.gen(function* () {
      const transaction = yield* signedBy([alice, bob]);
      for (const lost of [0, 1]) {
        const rows = new Map<string, string>();
        let writes = 0;
        const words = yield* over(
          () =>
            Effect.forEach([1, 2, 3], () =>
              Effect.map(Safe.propose(transaction), ({ queued }) => queued),
            ),
          {
            keys: Effect.sync(() => [...rows.keys()]),
            get: (key) => Effect.sync(() => rows.get(key)),
            // it writes the row, and its answer is lost
            set: (key, value) =>
              Effect.suspend(() => {
                rows.set(key, String(value));
                return writes++ === lost ? full() : Effect.void;
              }),
          },
        );
        expect(words[0]).toBe("Unknown");
        expect(words.slice(1)).toEqual(
          lost === 0 ? ["Signed", "Unchanged"] : ["Unchanged", "Unchanged"],
        );
      }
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
        reason: { _tag: "NotEnough" },
      });
      const [of] = (yield* signedBy([alice], { nonce: 9 })).confirmations;
      const wrong = { ...unsigned, confirmations: [of!] };
      expect(yield* Effect.flip(Safe.propose(wrong).pipe(over(service)))).toMatchObject({
        _tag: "SafeError",
        reason: { _tag: "Signature" },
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
        expect(refused).toMatchObject({ _tag: "SafeError", reason: { _tag: "Unreadable" } });
      }
      expect(yield* Effect.flip(Safe.hash({ safe, chainId: 0.1, fields: plain }))).toMatchObject({
        reason: { _tag: "Unreadable" },
      });
    }),
  );
});
