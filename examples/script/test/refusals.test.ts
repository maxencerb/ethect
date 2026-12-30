import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { assert, describe, layer } from "@effect/vitest";
import { Effect } from "effect";
import { Tx } from "@ethect/core";
import { Anvil, Eth } from "@ethect/core/rpc";
import { Chain, PAYER } from "../contracts/local.ts";
import { ALICE, balances, paidNobody, paidOnce, PAYROLL, setUp, silentNode } from "./support.ts";

layer(Chain, { buildPerTest: true, excludeTestServices: true })("does not pay", (it) => {
  it.effect("a file that changed after it was signed", () =>
    Effect.gen(function* () {
      const payroll = yield* setUp(PAYROLL);
      const before = yield* balances;
      yield* (yield* payroll.accept()).ended;
      writeFileSync(payroll.file, `${PAYROLL}alice.eth,7,USDC\n`);
      const run = yield* payroll.start();
      assert.strictEqual(yield* run.ended, 1);
      assert.include(run.output(), "is not what was signed");
      yield* paidOnce(before);
    }),
  );
});

describe.runIf(process.env["NIGHT"])("at night", () => {
  layer(Chain, { buildPerTest: true, excludeTestServices: true })("does not pay", (it) => {
    it.effect("when it cannot read its record, which it leaves there", () =>
      Effect.gen(function* () {
        const payroll = yield* setUp(PAYROLL);
        const before = yield* balances;
        const cut = '{ "rows": ["alice.eth,25';
        writeFileSync(payroll.recordFile, cut);
        const run = yield* payroll.start();
        assert.strictEqual(yield* run.ended, 1);
        assert.include(run.output(), "may be paid already");
        assert.strictEqual(readFileSync(payroll.recordFile, "utf8"), cut);
        yield* paidNobody(before);
      }),
    );

    it.effect("when it cannot write down what it signed", () =>
      Effect.gen(function* () {
        const payroll = yield* setUp(PAYROLL);
        const before = yield* balances;
        chmodSync(payroll.folder, 0o555);
        yield* Effect.addFinalizer(() => Effect.sync(() => chmodSync(payroll.folder, 0o755)));
        const run = yield* payroll.accept();
        assert.strictEqual(yield* run.ended, 1);
        assert.include(run.output(), "was not written");
        yield* paidNobody(before);
        assert.strictEqual(yield* Eth.getTransactionCount(PAYER, "pending"), 0);
      }),
    );

    it.effect("when the account used the nonce for something else", () =>
      Effect.gen(function* () {
        const payroll = yield* setUp(PAYROLL);
        const node = yield* silentNode({ takes: false });
        const first = yield* payroll.accept({ url: node.url });
        yield* node.heard;
        yield* first.kill;
        yield* Tx.send({ to: ALICE, value: 1n }).pipe(Tx.from(PAYER));
        const before = yield* balances;

        const second = yield* payroll.start();
        // The wait looks for what took the nonce once blocks went by.
        yield* Effect.forkScoped(
          Effect.forever(Effect.andThen(Anvil.mine(), Effect.sleep("1 second"))),
        );
        assert.strictEqual(yield* second.ended, 1, second.output());
        assert.include(second.output(), "paid nobody");
        yield* paidNobody(before);
      }),
    );

    it.effect("when the account lost its code before the block", () =>
      Effect.gen(function* () {
        yield* (yield* (yield* setUp(PAYROLL)).accept()).ended;
        const payroll = yield* setUp(PAYROLL);
        const before = yield* balances;
        yield* Anvil.setAutomine(false);
        const run = yield* payroll.accept();
        yield* run.says("Waiting");
        yield* Anvil.setCode(PAYER, "0x");
        yield* Anvil.mine();
        assert.strictEqual(yield* run.ended, 1, run.output());
        // The transaction succeeded, and ran nothing: the wait says so.
        assert.include(run.output(), "None of the calls ran");
        yield* paidNobody(before);
        // The same command finds its receipt: only what it did tells.
        const second = yield* payroll.start();
        assert.strictEqual(yield* second.ended, 1, second.output());
        assert.include(second.output(), "? 0.5 ETH to bob.eth");
        assert.deepStrictEqual(payroll.record().paid.doubts, [2, 3, 4]);
        yield* paidNobody(before);
      }),
    );
  });
});
