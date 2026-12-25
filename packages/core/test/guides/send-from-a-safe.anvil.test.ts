import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert } from "@effect/vitest";
import { ConfigProvider, Console, Effect, Fiber, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import {
  type Address,
  type Call,
  Connection,
  Erc20,
  type Hash,
  type Signer,
  type Transport,
  Tx,
  Wallets,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { TestWallet } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { programs } from "../harness/page.ts";
import * as Safes from "../harness/safes.ts";
import * as Service from "../harness/safeService.ts";
import { alice, as, bob, carol, nobody } from "../safe/owners.ts";
import { quickly, sendNow } from "../tx/kit.ts";
import { ethect } from "./ethect.ts";

// The files of `guides/send-from-a-safe`, taken from the page. The Safe is Safe's own contract, on the
// anvil of the harness, and its service is played in memory at the level of HTTP. The address of the
// Safe is the one thing that differs.

type Needs = SafeQueue.SafeQueue | Signer.Signer | Call.Reader | Transport.Transport;
type Program<A, R = never> = Effect.Effect<A, { readonly _tag: string }, Needs | R>;
interface Guide {
  readonly propose: (
    invoice: string,
    to: Address.Address,
    typed: string,
  ) => Program<Hash.Hash, never>;
  readonly waiting: Program<ReadonlyArray<string>>;
  readonly sign: (hash: Hash.Hash) => Program<string>;
  readonly execute: (hash: Hash.Hash) => Program<string, Signer.Sender>;
  readonly cancel: (hash: Hash.Hash) => Program<Safe.Proposed>;
  readonly pay: (
    safe: Address.Address,
    call: Call.Call<unknown, unknown>,
  ) => Effect.Effect<
    ReadonlyArray<Tx.Receipt>,
    { readonly _tag: string },
    Call.Reader | Transport.Transport
  >;
}

const ABC = [alice, bob, carol].map(({ address }) => address);
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" as Address.Address;

/** A Safe of alice, bob and carol that holds 2,000 USDC, and the files of the page for it. */
const opened = Effect.gen(function* () {
  const [from] = (yield* Eth.accounts()) as [Address.Address];
  const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
  yield* Anvil.setCode(USDC, yield* Eth.getCode(yield* deploy(TokenCode), "latest"));
  yield* sendNow(from, { to: USDC, data: Token.mint(safe, 2_000_000_000n) });
  const guide = yield* programs<Guide>(
    "guides/send-from-a-safe",
    ["treasury.ts", "propose.ts", "sign.ts", "execute.ts", "cancel.ts", "pay.ts"],
    undefined,
    {},
    (code) => code.replace("0x5FbDB2315678afecb367f032d93F642f64180aa3", safe),
  );
  // the folder where the signed payments are kept
  const folder = yield* Effect.acquireRelease(
    Effect.sync(() => mkdtempSync(join(tmpdir(), "treasury-"))),
    (folder) => Effect.sync(() => rmSync(folder, { recursive: true })),
  );
  const service = Service.make(ABC);
  const Queue = SafeQueue.hosted().pipe(Layer.provide(service.layer));
  return { safe, service, Queue, invoice: join(folder, "1207"), ...guide };
});

/** What a program prints, its log aside. */
const printed = Effect.fnUntraced(function* <A, E, R>(program: Effect.Effect<A, E, R>) {
  const lines: Array<string> = [];
  const log = (line: string) => void lines.push(line);
  yield* program.pipe(Effect.provideService(Console.Console, { ...console, log }));
  return lines.filter((line) => !/^(\[|The queue of)/.test(line));
});

const balanceOf = (account: Address.Address) => Erc20(USDC).balanceOf(account);

anvil("guides/send-from-a-safe", (it) => {
  it.effect("one owner proposes, another reads and signs, and it is paid once", () =>
    Effect.gen(function* () {
      const { Queue, service, invoice, propose, waiting, sign, execute } = yield* opened;
      yield* Effect.gen(function* () {
        const hash = yield* propose(invoice, carol.address, "1500.5").pipe(as(alice));
        // the script runs again, with another amount: the same payment, and nothing new is told
        assert.strictEqual(yield* propose(invoice, carol.address, "9").pipe(as(alice)), hash);
        assert.deepStrictEqual(yield* waiting.pipe(as(bob)), [
          `#0 ${hash}`,
          "  transfer(0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC, 1500500000 = 1500.5 USDC) on 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
        ]);
        // too early: nothing is sent
        assert.strictEqual(yield* execute(hash).pipe(as(bob)), "Confirming");
        assert.strictEqual(yield* sign(hash).pipe(as(bob)), "2 of 2 signed");
        assert.strictEqual(yield* sign(hash).pipe(as(bob)), "2 of 2 signed");
        assert.strictEqual(yield* execute(hash).pipe(as(bob)), "Executed");
        // each program again, once it is over
        assert.strictEqual(yield* execute(hash).pipe(as(alice)), "Executed");
        assert.strictEqual(yield* propose(invoice, carol.address, "1500.5").pipe(as(alice)), hash);
        assert.deepStrictEqual(yield* waiting.pipe(as(bob)), []);
        assert.strictEqual(yield* balanceOf(carol.address), 1_500_500_000n);
      }).pipe(Effect.provide(Queue));
      assert.isNotEmpty(service.received);
    }).pipe(quickly),
  );

  it.effect("a script that stops before the service has the payment proposes the same one", () =>
    Effect.gen(function* () {
      const { service, Queue, invoice, propose, waiting } = yield* opened;
      const run = propose(invoice, nobody, "20").pipe(as(alice));
      // the service is away: the payment is signed, and kept
      const Away = SafeQueue.SafeQueue.pipe(
        Effect.map((queue) => ({
          ...queue,
          put: () =>
            Effect.fail(
              new SafeQueue.Error({ reason: { _tag: "Unavailable" }, message: "It is away" }),
            ),
        })),
        Layer.effect(SafeQueue.SafeQueue),
        Layer.provide(Queue),
      );
      const failure = yield* Effect.flip(run.pipe(Effect.provide(Away)));
      assert.strictEqual(failure._tag, "SafeQueueError");
      assert.lengthOf(
        service.received.filter(({ method }) => method === "POST"),
        0,
      );
      yield* Effect.gen(function* () {
        const hash = yield* run;
        assert.strictEqual((yield* waiting)[0], `#0 ${hash}`);
      }).pipe(as(alice), Effect.provide(Queue));
    }).pipe(quickly),
  );

  it.effect("the owners are told when an answer was lost, and once when none is", () =>
    Effect.gen(function* () {
      const { Queue, invoice, propose } = yield* opened;
      const told = [`Tell the owners that ${invoice} waits`];
      const run = printed(propose(invoice, nobody, "20").pipe(as(alice)));
      // the service keeps the payment, and its answer is lost
      const Deaf = SafeQueue.SafeQueue.pipe(
        Effect.map((queue) => ({
          ...queue,
          put: (entry: SafeQueue.Entry) =>
            Effect.andThen(
              queue.put(entry),
              Effect.fail(
                new SafeQueue.Error({
                  reason: { _tag: "Unavailable" },
                  message: "It did not answer",
                  mayHaveIt: true,
                }),
              ),
            ),
        })),
        Layer.effect(SafeQueue.SafeQueue),
        Layer.provide(Queue),
      );
      assert.deepStrictEqual(yield* Effect.provide(run, Deaf), told);
      assert.deepStrictEqual(yield* Effect.provide(run, Queue), []);
      const other = printed(propose(`${invoice}-b`, nobody, "20").pipe(as(alice)));
      assert.deepStrictEqual(yield* Effect.provide(other, Queue), [
        `Tell the owners that ${invoice}-b waits`,
      ]);
      assert.deepStrictEqual(yield* Effect.provide(other, Queue), []);
    }).pipe(quickly),
  );

  it.effect("a payment that is taken back never runs", () =>
    Effect.gen(function* () {
      const { Queue, invoice, propose, sign, execute, cancel } = yield* opened;
      yield* Effect.gen(function* () {
        const hash = yield* propose(invoice, carol.address, "20").pipe(as(alice));
        const { safeTxHash } = yield* Effect.map(cancel(hash).pipe(as(alice)), (proposed) => {
          const submitted = Safe.submitted(proposed);
          assert(submitted._tag === "Some");
          return submitted.value;
        });
        yield* sign(safeTxHash).pipe(as(bob));
        assert.strictEqual(yield* execute(safeTxHash).pipe(as(bob)), "Executed");
        // what the page tells to look for, once no reorg can undo it
        yield* Anvil.mine(10);
        assert.strictEqual(yield* execute(hash).pipe(as(bob)), "Replaced");
        assert.strictEqual(yield* balanceOf(carol.address), 0n);
      }).pipe(Effect.provide(Queue));
    }).pipe(quickly),
  );

  it.effect("the code you have proposes, and gets the receipt whoever executes it", () =>
    Effect.gen(function* () {
      const { safe, service, Queue, pay, waiting, sign, execute } = yield* opened;
      const env = ConfigProvider.fromUnknown({ PRIVATE_KEY: alice.hex });
      // the program has its own layer of the service: only what goes to Safe is answered by it
      const served = yield* FetchHttpClient.Fetch.pipe(Effect.provide(service.layer));
      const Fetch = Layer.succeed(FetchHttpClient.Fetch)((input, init) =>
        new URL(input instanceof Request ? input.url : input).host === "api.safe.global"
          ? served(input, init)
          : fetch(input, init),
      );
      const paying = yield* pay(safe, Erc20(USDC).transfer(carol.address, 5n)).pipe(
        Effect.provide([Fetch, ConfigProvider.layer(env)]),
        Effect.forkChild,
      );
      yield* Effect.gen(function* () {
        const [first] = yield* Effect.repeat(waiting, { until: (lines) => lines.length > 0 });
        const hash = first!.split(" ")[1] as Hash.Hash;
        yield* sign(hash);
        assert.strictEqual(yield* execute(hash), "Executed");
      }).pipe(as(bob), Effect.provide(Queue));
      const [receipt] = yield* Fiber.join(paying);
      assert.strictEqual(receipt!.from, bob.address);
      assert.strictEqual(yield* balanceOf(carol.address), 5n);
    }).pipe(quickly),
  );

  it.effect("in a page, the owner is the connected wallet", () =>
    Effect.gen(function* () {
      const { safe } = yield* opened;
      const wallet = yield* TestWallet.make({ accounts: [alice.address] });
      const app = yield* ethect(Layer.merge(Wallets.of([wallet.wallet]), SafeQueue.memory));
      yield* app.click(Connection.connect(wallet.wallet));
      const status = yield* yield* app.click(
        Tx.submit(Erc20(USDC).transfer(nobody, 200n)).pipe(
          Effect.provide(Safe.signer(safe)),
          Effect.flatMap(Safe.status),
        ),
      );
      assert.deepStrictEqual([status._tag, status.confirmedBy], ["Confirming", [alice.address]]);
    }),
  );
});
