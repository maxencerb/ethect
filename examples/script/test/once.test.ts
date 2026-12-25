import { readdirSync } from "node:fs";
import { assert, describe, layer } from "@effect/vitest";
import { Effect } from "effect";
import { Anvil } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";
import { Chain } from "../contracts/local.ts";
import { balances, paidNobody, paidOnce, PAYROLL, setUp, silentNode } from "./support.ts";

layer(Chain, { buildPerTest: true, excludeTestServices: true })("pays once", (it) => {
  it.effect("run twice", () =>
    Effect.gen(function* () {
      const payroll = yield* setUp(PAYROLL);
      const before = yield* balances;
      const first = yield* payroll.accept();
      assert.strictEqual(yield* first.ended, 0, first.output());
      yield* paidOnce(before);
      const { hash, paid } = payroll.record();
      assert.include(first.output(), `Paid in block ${paid.block}, by ${hash}`);

      // It asks for no password: it signs nothing.
      const second = yield* payroll.start();
      assert.strictEqual(yield* second.ended, 0, second.output());
      assert.include(second.output(), "Nothing new is signed");
      assert.include(second.output(), `Paid in block ${paid.block}, by ${hash}`);
      yield* paidOnce(before);
      assert.deepStrictEqual(readdirSync(payroll.folder), ["payroll.csv", "payroll.csv.paid.json"]);
    }),
  );

  for (const takes of [false, true]) {
    const where = takes ? "after the node took it" : "before the node had it";
    it.effect(`killed once signed, ${where}, while the node is silent`, () =>
      Effect.gen(function* () {
        const payroll = yield* setUp(PAYROLL);
        const before = yield* balances;
        const node = yield* silentNode({ takes });
        const first = yield* payroll.accept({ url: node.url });
        yield* node.heard;
        yield* first.kill;
        assert.notInclude(first.output(), "Paid in block");
        assert.isDefined(payroll.record());
        if (takes) yield* paidOnce(before);
        else yield* paidNobody(before);

        // It says where it stands with --dry-run, and still sends nothing.
        const asked = yield* payroll.start({ args: ["--dry-run"] });
        assert.strictEqual(yield* asked.ended, 0, asked.output());
        if (!takes) yield* paidNobody(before);

        const second = yield* payroll.start();
        assert.strictEqual(yield* second.ended, 0, second.output());
        assert.include(second.output(), "Paid in block");
        yield* paidOnce(before);
        assert.isDefined(payroll.record().paid);
      }),
    );
  }
});

describe.runIf(process.env["NIGHT"])("at night", () => {
  layer(Chain, { buildPerTest: true, excludeTestServices: true })("pays once", (it) => {
    it.effect("killed while it waits for a block", () =>
      Effect.gen(function* () {
        const payroll = yield* setUp(PAYROLL);
        const before = yield* balances;
        yield* Anvil.setAutomine(false);
        const first = yield* payroll.accept();
        yield* first.says("Waiting for its block");
        yield* first.kill;
        yield* paidNobody(before);

        // It is mined while nobody looks.
        yield* Anvil.mine();
        const second = yield* payroll.start();
        assert.strictEqual(yield* second.ended, 0, second.output());
        yield* paidOnce(before);
      }),
    );

    it.effect("on a computer that slept, and woke up", () =>
      Effect.gen(function* () {
        const payroll = yield* setUp(PAYROLL);
        const before = yield* balances;
        yield* Anvil.setAutomine(false);
        const run = yield* payroll.accept();
        yield* run.says("Waiting for its block");
        run.child.kill("SIGSTOP");
        yield* Anvil.mine();
        yield* Effect.sleep("2 seconds");
        run.child.kill("SIGCONT");
        assert.strictEqual(yield* run.ended, 0, run.output());
        yield* paidOnce(before);
      }),
    );

    it.effect("killed at the question: nothing is left, and the next run asks again", () =>
      Effect.gen(function* () {
        const payroll = yield* setUp(PAYROLL);
        const before = yield* balances;
        const first = yield* payroll.unlock();
        yield* first.says("to pay");
        yield* first.kill;
        assert.isUndefined(payroll.record());
        const second = yield* payroll.accept();
        assert.strictEqual(yield* second.ended, 0, second.output());
        yield* paidOnce(before);
      }),
    );

    it.effect("when a reorg takes the payment back: the next run sends it again", () =>
      Effect.gen(function* () {
        const payroll = yield* setUp(PAYROLL);
        const before = yield* balances;
        yield* (yield* payroll.accept()).ended;
        yield* AnvilNode.reorg(1);
        yield* paidNobody(before);
        const { hash, paid } = payroll.record();

        const run = yield* payroll.start();
        assert.strictEqual(yield* run.ended, 0, run.output());
        yield* paidOnce(before);
        assert.strictEqual(payroll.record().hash, hash);
        assert.notStrictEqual(payroll.record().paid.blockHash, paid.blockHash);
      }),
    );

    it.effect("when the node forgets the transaction while it waits", () =>
      Effect.gen(function* () {
        const payroll = yield* setUp(PAYROLL);
        const before = yield* balances;
        yield* Anvil.setAutomine(false);
        const run = yield* payroll.accept();
        yield* run.says("Waiting");
        yield* Anvil.dropAllTransactions();
        yield* Effect.forkScoped(
          Effect.forever(Effect.andThen(Anvil.mine(), Effect.sleep("1 second"))),
        );
        assert.strictEqual(yield* run.ended, 0, run.output());
        yield* paidOnce(before);
      }),
    );

    it.effect("from two terminals at once", () =>
      Effect.gen(function* () {
        const payroll = yield* setUp(PAYROLL);
        const before = yield* balances;
        const runs = yield* Effect.all([payroll.unlock(), payroll.unlock()], { concurrency: 2 });
        yield* Effect.forEach(runs, (run) => run.says("to pay"));
        yield* Effect.forEach(runs, (run) => run.type("yes"));
        const codes = yield* Effect.forEach(runs, (run) => run.ended);
        const output = runs.map((run) => run.output()).join("\n");
        assert.deepStrictEqual(
          codes.toSorted((a, b) => a! - b!),
          [0, 1],
          output,
        );
        assert.include(output, "another run signed this payroll");
        yield* paidOnce(before);
      }),
    );
  });
});
