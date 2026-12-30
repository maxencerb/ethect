import { assert, beforeAll, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Scope } from "effect";
import { TestClock } from "effect/testing";
import { type Call, type Hash, type Signer, Transport, Tx } from "../../src/index.ts";
import { programs } from "../harness/page.ts";
import { Alice, bob, pay } from "../signer/local/kit.ts";
import * as Ledger from "../signer/local/ledger.ts";

// The program of `reference/tx/storing`, run as the page has it, and stopped at each step: before
// a write to the database or a send, and after it, when nobody hears that it was done. Whatever
// happened, each payment is made once.

interface Payments {
  readonly pay: (
    id: string,
    call: Call.Call<unknown>,
  ) => Effect.Effect<unknown, unknown, Signer.Sender | Transport.Transport>;
  readonly resume: Effect.Effect<unknown, unknown, Transport.Transport>;
}
let page: Payments;
const scope = Scope.makeUnsafe();
beforeAll(async () => {
  page = await Effect.runPromise(
    Effect.provideService(programs("reference/tx/storing", ["payments.ts"]), Scope.Scope, scope),
  );
  return () => Effect.runPromise(Scope.close(scope, Exit.void));
});

interface Row {
  readonly signed?: Signer.Signed;
  readonly transaction?: Hash.Hash;
}

/** A node, the database, and the processes that use them, one after the other. */
const world = () => {
  const node = Ledger.make();
  const table = new Map<string, Row>();
  const isOpen = ({ transaction }: Row) => transaction === undefined;

  /**
   * A process: its signer and its transport are new, and know nothing of the ones before. It stops
   * at the step `stopsAt`, and what it would do after reaches nobody. With `isCut`, it is what it
   * runs that is cut there, and the process goes on.
   */
  const process = <A, E>(
    run: Effect.Effect<A, E, Signer.Sender | Transport.Transport>,
    stopsAt = Infinity,
    after?: Effect.Effect<unknown, unknown, Signer.Sender | Transport.Transport>,
  ) =>
    Effect.gen(function* () {
      let steps = 0;
      let isStopped = false;
      const isCut = after !== undefined;
      const here = Effect.suspend(() => {
        if (isStopped && !isCut) return Effect.never;
        if (steps++ !== stopsAt) return Effect.void;
        isStopped = true;
        return Effect.never;
      });
      const step = <A, E, R>(does: Effect.Effect<A, E, R>) =>
        Effect.andThen(here, Effect.tap(does, here));
      const write = <A>(does: () => A) => step(Effect.sync(does));
      const rows = {
        signed: (id: string, signed: Signer.Signed) => write(() => void table.set(id, { signed })),
        paid: (id: string, transaction: Hash.Hash) =>
          write(() => {
            const other = [...table].find(([, row]) => row.transaction === transaction);
            if (other !== undefined) return other[0] === id;
            table.set(id, { ...table.get(id), transaction });
            return true;
          }),
        remove: (id: string) => write(() => void table.delete(id)),
        open: Effect.sync(() =>
          [...table].flatMap(([id, row]) => (isOpen(row) ? [{ id, signed: row.signed! }] : [])),
        ),
      };
      const transport = yield* Transport.Transport;
      const own = Transport.Transport.of({
        ...transport,
        request: (method, params) => {
          const asked = transport.request(method, params);
          return method.startsWith("eth_sendRaw") ? step(asked) : asked;
        },
      });
      Object.assign(globalThis, { rows });
      yield* Effect.gen(function* () {
        const running = yield* Effect.forkDetach(Effect.exit(run));
        // a block every two seconds, until it is over or stopped
        for (let block = 0; block < 100 && !isStopped; block++) {
          yield* TestClock.adjust("2 seconds");
          if (running.pollUnsafe() !== undefined) break;
          node.mine();
        }
        // a process that stops waits for nothing it would do at its end
        yield* isCut ? Fiber.interrupt(running) : Effect.forkDetach(Fiber.interrupt(running));
        if (isStopped && isCut) {
          const next = yield* Effect.forkChild(Effect.exit(after));
          while (next.pollUnsafe() === undefined) {
            yield* TestClock.adjust("2 seconds");
            node.mine();
          }
        }
      }).pipe(Effect.provide(Alice), Effect.provideService(Transport.Transport, own));
      return isStopped;
    }).pipe(node.provide);

  /** What a program does when it starts: it resumes, and makes the payments that have no row. */
  const start = (ids: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      yield* page.resume;
      yield* Effect.forEach(
        ids.filter((id) => !table.has(id)),
        (id) => page.pay(id, payment),
        { discard: true },
      );
    });
  return { node, table, process, start };
};

const payment = pay(bob.address, 7n);
const higher = { maxFeePerGas: 10n ** 10n, maxPriorityFeePerGas: 10n ** 9n };

/** Presses a button on the payment of a row, once it is sent, and leaves it as it ends. */
const pressing = (
  { table, node }: ReturnType<typeof world>,
  press: (sent: Tx.Pending) => Effect.Effect<unknown, unknown, Signer.Sender | Transport.Transport>,
) =>
  Effect.gen(function* () {
    yield* Effect.yieldNow.pipe(Effect.repeat({ until: () => node.isWaiting() }));
    yield* Effect.exit(press(Tx.fromSigned(table.get("one")!.signed!)));
  });

/** What the first process does, and which payments there are in the end. */
const cases: Readonly<
  Record<
    string,
    {
      readonly ids: ReadonlyArray<string>;
      readonly run: (
        made: ReturnType<typeof world>,
      ) => Effect.Effect<unknown, unknown, Signer.Sender | Transport.Transport>;
    }
  >
> = {
  "one payment": { ids: ["one"], run: () => page.pay("one", payment) },
  "two alike": {
    ids: ["one", "two"],
    run: () => Effect.all([page.pay("one", payment), page.pay("two", payment)], { concurrency: 2 }),
  },
  "a time limit, and a node that is slow": {
    ids: ["one"],
    run: ({ node }) =>
      Effect.suspend(() => {
        node.state.arrivesIn = 3_000;
        return Effect.flip(page.pay("one", payment)).pipe(Tx.timeout("1 second"));
      }),
  },
  "a time limit, before the block": {
    ids: ["one"],
    run: () => Effect.flip(page.pay("one", payment)).pipe(Tx.timeout("1 second")),
  },
  "a raise": {
    ids: ["one"],
    run: (world) =>
      Effect.all(
        [page.pay("one", payment), pressing(world, (sent) => Tx.speedUp(sent, { fees: higher }))],
        { concurrency: 2 },
      ),
  },
  "a raise that is refused": {
    ids: ["one"],
    run: (world) =>
      Effect.all(
        [
          page.pay("one", payment),
          pressing(world, (sent) => Effect.flip(Tx.speedUp(sent, { maxGasPrice: 1n }))),
        ],
        { concurrency: 2 },
      ),
  },
  "a cancel": {
    ids: ["one"],
    run: (world) =>
      Effect.all(
        [page.pay("one", payment), pressing(world, (sent) => Tx.cancel(sent, { fees: higher }))],
        { concurrency: 2 },
      ),
  },
};

describe("the payments of the page, each made once", () => {
  for (const [name, { ids, run }] of Object.entries(cases)) {
    for (const how of ["the process stops", "it is cut, and the process pays another"] as const) {
      it.effect(`${name}: ${how}, at each step`, () =>
        Effect.gen(function* () {
          const all = how === "the process stops" ? ids : [...ids, "another"];
          let isStopped = true;
          let steps = 0;
          for (; isStopped; steps++) {
            const here = world();
            const { node, table, process, start } = here;
            const another = all === ids ? undefined : page.pay("another", payment);
            isStopped = yield* process(run(here), steps, another);
            // it starts again until nothing is left to do: a cancelled payment is made after all
            for (let starts = 0; starts < 3; starts++) yield* process(start(all));
            const made = node.chain().filter(({ value }) => value === 7n);
            const said = [...table].map(([id, { transaction }]) => [id, transaction]);
            assert.deepStrictEqual(
              [...table.keys()].toSorted(),
              all.toSorted(),
              `step ${steps}: each is said to be paid`,
            );
            assert.lengthOf(made, all.length, `step ${steps}: ${JSON.stringify(said)}`);
            assert.sameMembers(
              said.map(([, hash]) => hash),
              made.map(({ hash }) => hash),
            );
          }
          // a write and a send, or more, each stopped before it and after it
          assert.isAtLeast(steps, 4);
        }),
      );
    }
  }
});
