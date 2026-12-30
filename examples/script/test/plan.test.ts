import { assert, describe, it, layer } from "@effect/vitest";
import { Effect, Option } from "effect";
import { Address, Amount, Delegation, Transaction } from "@ethect/core";
import { Anvil, Eth } from "@ethect/core/rpc";
import { Addresses } from "@ethect/examples-devnet";
import { Chain, KEY_FILE, PAYER } from "../contracts/local.ts";
import { parse } from "../src/file.ts";
import { ALICE, holdings, setUp, silentNode } from "./support.ts";

const HEADER = "to,amount,token\n";

describe("the file", () => {
  it("is read as Excel writes it, without its empty lines and its remarks", () => {
    const { rows, problems } = parse(
      "\uFEFFTo, Amount, Token\r\n\r\n# March\r\nalice.eth, 1.5 ,USDC\r\n",
    );
    assert.deepStrictEqual(problems, []);
    assert.deepStrictEqual(rows, [{ line: 4, to: "alice.eth", amount: "1.5", token: "USDC" }]);
  });

  it("is refused with the number of each line that is wrong", () => {
    const { problems } = parse('name;amount\nalice.eth,"1,000",USDC\nbob.eth,,USDC\n');
    assert.lengthOf(problems, 3);
    assert.isTrue(problems.every((problem, index) => problem.startsWith(`line ${index + 1}:`)));
    assert.deepStrictEqual(parse(HEADER).problems, ["the file has no payment"]);
  });

  it("is refused for what a terminal would obey, and does not repeat it", () => {
    const escape = String.fromCharCode(27);
    const { rows, problems } = parse(`${HEADER}alice.eth,1,US${escape}[2KDC\nbob.eth,\t1,USDC\n`);
    assert.deepStrictEqual(problems, ["line 2: it holds a character that is no text"]);
    assert.lengthOf(rows, 1); // a tab is one
  });
});

layer(Chain, { excludeTestServices: true })("before it pays", (it) => {
  it.effect("says all that is wrong with the lines, and asks for no password", () =>
    Effect.gen(function* () {
      const { start } = yield* setUp(
        `${HEADER}nobody.eth,1,USDC
0x70997970C51812dc3A010C7d01b50e0d17dc79c8,1,USDC
alice.eth,1.1234567,USDC
alice.eth,0,ETH
alice.eth,1,DOGE
alice.eth,1,${ALICE}
${Addresses.USDC},1,USDC
bob.eth,1,USDC
`,
      );
      const run = yield* start();
      assert.strictEqual(yield* run.ended, 1);
      const lines = run.output().trim().split("\n");
      const numbers = lines.map((line) => Number(/^line (\d+):/.exec(line)?.[1]));
      assert.deepStrictEqual(numbers, [2, 3, 4, 5, 6, 7, 8], run.output());
    }),
  );

  it.effect("does not show a private key that is in the column of the amounts", () =>
    Effect.gen(function* () {
      const key = `0x${"ac09".repeat(16)}`;
      const { start } = yield* setUp(`${HEADER}alice.eth,${key},USDC\n`);
      const run = yield* start();
      assert.strictEqual(yield* run.ended, 1);
      assert.include(run.output(), "line 2: ");
      assert.include(run.output(), "a text of 66 characters");
      assert.notInclude(run.output(), "ac09");
    }),
  );

  it.effect("shows who gets what, and stops there with --dry-run", () =>
    Effect.gen(function* () {
      const { unlock, record } = yield* setUp(
        `${HEADER}alice.eth,100,USDC\nbob.eth,0.5,ETH\nalice.eth,30,USDT\n`,
      );
      const run = yield* unlock({ args: ["--dry-run", "--keystore", KEY_FILE] });
      assert.strictEqual(yield* run.ended, 0, run.output());
      const output = run.output();
      assert.include(output, `100 USDC  to alice.eth ${Address.checksum(ALICE)}`);
      assert.include(output, "Total 100 USDC of the 10000 it has");
      assert.match(output, /Gas {3}0\.000\d+ ETH at most/);
      assert.include(output, "lines 2, 4 pay the same");
      assert.include(output, "EIP-7702");
      assert.include(output, "Nothing was signed or sent.");
      assert.notInclude(output, 'Type "yes"');
      assert.isUndefined(record());
      assert.strictEqual(yield* Eth.getTransactionCount(PAYER, "pending"), 0);
    }),
  );
});

describe.runIf(process.env["NIGHT"])("at night", () => {
  layer(Chain, { excludeTestServices: true })("before it pays", (it) => {
    it.effect(
      "does not show a secret that is in another column, and does not ask the node of it",
      () =>
        Effect.gen(function* () {
          const digits = "ac09".repeat(16);
          const phrase = "test test test test test test test test test test test junk";
          const { start } = yield* setUp(
            `${HEADER}0x${digits},1,USDC\n${digits},1,USDC\n${phrase},1,USDC\nalice.eth,1,0x${digits}\nalice.eth,1,${digits}\n`,
          );
          const { url, asked } = yield* silentNode({ takes: true });
          const run = yield* start({ url });
          assert.strictEqual(yield* run.ended, 1);
          const lines = run.output().trim().split("\n");
          const numbers = lines.map((line) => Number(/^line (\d+):/.exec(line)?.[1]));
          assert.deepStrictEqual(numbers, [2, 3, 4, 5, 6], run.output());
          assert.notInclude(run.output(), "ac09");
          assert.notInclude(run.output(), "junk");
          // the names were asked, as text in hex: a name goes to the node as it is
          const inHex = (text: string) => Buffer.from(text).toString("hex");
          assert.include(asked(), inHex("alice"));
          for (const secret of ["ac09ac09", "junk"]) {
            assert.notInclude(asked(), secret);
            assert.notInclude(asked(), inHex(secret));
          }
        }),
    );

    it.effect("says what is missing, and which line would fail", () =>
      Effect.gen(function* () {
        const { unlock } = yield* setUp(
          `${HEADER}alice.eth,9000,USDC\nbob.eth,2000,USDC\n${Addresses.WETH},1,USDT\n${Addresses.USDT},1,ETH\n`,
        );
        const run = yield* unlock();
        assert.strictEqual(yield* run.ended, 1);
        assert.include(run.output(), "Fails 1000 USDC are missing");
        // the contract of USDT takes no ether
        assert.include(run.output(), "Fails line 5: ");
        assert.notInclude(run.output(), 'Type "yes"');
      }),
    );

    for (const answer of ["y", "no", ""]) {
      it.effect(`takes "${answer}" for a no`, () =>
        Effect.gen(function* () {
          const { unlock, record } = yield* setUp(`${HEADER}alice.eth,1,USDC\n`);
          const run = yield* unlock();
          yield* run.says("to pay");
          yield* run.type(answer);
          assert.strictEqual(yield* run.ended, 0);
          assert.include(run.output(), "Nothing was signed or sent.");
          assert.isUndefined(record());
        }),
      );
    }

    it.effect("says so when nobody is there to answer", () =>
      Effect.gen(function* () {
        const { start } = yield* setUp(`${HEADER}alice.eth,1,USDC\n`);
        const run = yield* start();
        run.child.stdin?.end();
        assert.strictEqual(yield* run.ended, 1);
        assert.include(run.output(), "Nothing was signed or sent.");
      }),
    );

    it.effect("asks for the password three times, and never shows it", () =>
      Effect.gen(function* () {
        const { start } = yield* setUp(`${HEADER}alice.eth,1,USDC\n`);
        const run = yield* start();
        for (let time = 0; time < 3; time++) {
          yield* run.says("Password of");
          yield* run.type("open sesame");
          yield* run.says("The password is not the one");
        }
        assert.strictEqual(yield* run.ended, 1);
        assert.notInclude(run.output(), "sesame");
      }),
    );
  });
});

layer(Chain, { excludeTestServices: true })("the account", (it) => {
  it.effect("of a phrase pays one person, and takes no code for it", () =>
    Effect.gen(function* () {
      const { start, record } = yield* setUp(`${HEADER}alice.eth,12.5,USDC\n`);
      const before = yield* holdings(ALICE);
      const run = yield* start({ args: ["--phrase", "--account", "3"] });
      yield* run.says("Seed phrase");
      yield* run.type("test test test test test test test test test test test junk");
      yield* run.says("to pay");
      yield* run.type("yes");
      assert.strictEqual(yield* run.ended, 0, run.output());
      assert.strictEqual((yield* holdings(ALICE)).usdc - before.usdc, 12_500_000n);
      assert.notInclude(run.output(), "junk");
      assert.isTrue(Option.isNone(yield* Delegation.get(Address.makeUnsafe(record().from))));
    }),
  );
});

describe.runIf(process.env["NIGHT"])("at night", () => {
  layer(Chain, { excludeTestServices: true })("the account", (it) => {
    it.effect("pays no more for the gas than was shown", () =>
      Effect.gen(function* () {
        // the first time, it also takes the code that pays several at once
        for (const isFirst of [true, false]) {
          const { unlock, record } = yield* setUp(
            `${HEADER}alice.eth,${isFirst ? 1 : 2},USDC\nbob.eth,1,USDC\n`,
          );
          const run = yield* unlock();
          yield* run.says("to pay");
          // the fees go up while the person reads
          const block = yield* Eth.getBlockByNumber("latest", false);
          yield* Anvil.setNextBlockBaseFeePerGas((block!.baseFeePerGas! * 3n) / 2n);
          yield* Anvil.mine();
          yield* run.type("yes");
          assert.strictEqual(yield* run.ended, 0, run.output());
          const [, shown] = /Gas {3}([\d.]+) ETH/.exec(run.output())!;
          const { transaction } = yield* Transaction.parse(record().raw);
          const most = transaction.gas! * transaction.maxFeePerGas!;
          assert.strictEqual(Amount.format(most, 18), shown);
          assert.strictEqual(run.output().includes("EIP-7702"), isFirst);
        }
      }),
    );
  });
});
