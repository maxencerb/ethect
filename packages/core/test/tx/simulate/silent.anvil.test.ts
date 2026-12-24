import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Abi, AbiError, type Address, Contract, Erc20, Fn, Tx } from "../../../src/index.ts";
import * as CompiledSilent from "../../fixtures/contracts/Silent.ts";
import * as CompiledToken from "../../fixtures/contracts/Token.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Counting from "../../harness/counting.ts";
import { deploy } from "../../harness/deploy.ts";
import { alice, bob, made, send } from "./kit.ts";

// A token that returns nothing where ERC-20 says `bool`, as USDT does, simulated with `Erc20`.

/** Each way of running the calls, and the one the library picks. */
const ways: ReadonlyArray<Pick<Tx.SimulateOptions, "method">> = [
  {},
  { method: "override" },
  { method: "simulateV1" },
];

const mint = Fn.nonpayable()("mint", { inputs: [Abi.address, Abi.uint256] });

/** The params of each `eth_getCode` a program sent: an address in lowercase, and a block. */
const codesOf = (counting: ReturnType<typeof Counting.make>) =>
  counting.requests
    .filter(({ method }) => method === "eth_getCode")
    .map(({ params }) => (params as ReadonlyArray<string>).map((param) => param.toLowerCase()));

const NOBODY = made(77);
const missing = (name: string, at: Address.Address) =>
  `${name}: it returned no data: there is no contract at ${at}`;

anvil("Tx.simulate on a token that returns nothing", (it) => {
  it.effect("gives true for transfer, approve and transferFrom, in each way", () =>
    Effect.gen(function* () {
      const token = yield* deploy(CompiledSilent);
      yield* send(alice, { to: token, data: mint(alice, 10n) });
      const usdt = Erc20(token);
      for (const way of ways) {
        const counting = Counting.make();
        const { results } = yield* Tx.simulate(
          [
            usdt.approve(alice, 4n),
            usdt.transferFrom(alice, bob, 4n),
            usdt.transfer(bob, 1n),
            usdt.balanceOf(bob),
          ],
          { from: alice, ...way },
        ).pipe(counting.provide);
        assert.deepStrictEqual(results, [true, true, true, 5n]);
        // its code is asked once, whatever the number of calls
        assert.deepStrictEqual(
          codesOf(counting).filter(([address]) => address === token),
          [[token, "latest"]],
        );
      }
      const { results } = yield* Tx.simulate(usdt.approve(bob, 1n), { from: alice });
      assert.deepStrictEqual(results, [true]);
      // the errors a token adds, and a contract that extends the standard, change nothing of it
      const Token = Contract.extend(Erc20, Abi.parse(["error Paused()"]));
      const extended = yield* Tx.simulate(Token(token).transfer(bob, 1n), { from: alice });
      assert.deepStrictEqual(extended.results, [true]);
    }),
  );

  it.effect("still says what the token refused", () =>
    Effect.gen(function* () {
      const token = yield* deploy(CompiledSilent);
      const counting = Counting.make();
      // an allowance goes from one amount to another through 0, as USDT has it
      const again = [Erc20(token).approve(bob, 1n), Erc20(token).approve(bob, 2n)];
      const failure = yield* Effect.flip(Tx.simulate(again, { from: alice })).pipe(
        counting.provide,
      );
      assert.instanceOf(failure, Tx.Reverted);
      assert.strictEqual(failure.call, 1);
      assert.strictEqual(failure.reason._tag, "RevertUnknown");
    }),
  );

  it.effect("fails for an address with no code, as a transfer there moves nothing", () =>
    Effect.gen(function* () {
      const token = yield* deploy(CompiledSilent);
      for (const way of ways) {
        const failure = yield* Effect.flip(
          Tx.simulate([Erc20(token).approve(bob, 1n), Erc20(NOBODY).transfer(bob, 1n)], {
            from: alice,
            ...way,
          }),
        );
        assert.instanceOf(failure, AbiError.AbiError);
        assert.strictEqual(failure.message, missing("transfer", NOBODY));
      }
      const alone = yield* Effect.flip(Tx.simulate(Erc20(NOBODY).approve(bob, 1n)));
      assert.strictEqual(alone.message, missing("approve", NOBODY));
      // any other function has no such reading, and the message names both causes
      const read = yield* Effect.flip(Tx.simulate(Erc20(NOBODY).balanceOf(bob)));
      assert.strictEqual(
        read.message,
        `balanceOf: it returned no data: there may be no contract at ${NOBODY}, or the function returns nothing`,
      );
    }),
  );

  it.effect("takes the code of the state override, and asks at the block given", () =>
    Effect.gen(function* () {
      const token = yield* deploy(CompiledSilent);
      const counting = Counting.make();
      yield* Effect.gen(function* () {
        const placed = { [NOBODY]: { code: CompiledSilent.runtime } };
        const there = yield* Tx.simulate(Erc20(NOBODY).approve(bob, 1n), {
          from: alice,
          stateOverride: placed,
        });
        assert.deepStrictEqual(there.results, [true]);
        const emptied = yield* Effect.flip(
          Tx.simulate(Erc20(token).approve(bob, 1n), {
            from: alice,
            stateOverride: { [token]: { code: "0x" } },
          }),
        );
        assert.strictEqual(emptied.message, missing("approve", token));
        assert.deepStrictEqual(codesOf(counting), []);
        // before the token was there
        const before = yield* Effect.flip(
          Tx.simulate(Erc20(token).approve(bob, 1n), { from: alice, block: 0n }),
        );
        assert.strictEqual(before.message, missing("approve", token));
        assert.deepStrictEqual(codesOf(counting), [[token, "0x0"]]);
      }).pipe(counting.provide);
    }),
  );

  it.effect("asks nothing more for a token that returns a bool", () =>
    Effect.gen(function* () {
      const token = yield* deploy(CompiledToken);
      for (const way of ways) {
        const counting = Counting.make();
        const { results } = yield* Tx.simulate(
          [Erc20(token).approve(bob, 1n), Erc20(token).approve(bob, 2n)],
          { from: alice, ...way },
        ).pipe(counting.provide);
        assert.deepStrictEqual(results, [true, true]);
        assert.lengthOf(counting.requests, way.method === undefined ? 2 : 1);
      }
      const counting = Counting.make();
      yield* Tx.simulate(Erc20(token).approve(bob, 1n)).pipe(counting.provide);
      assert.lengthOf(counting.requests, 1);
    }),
  );
});
