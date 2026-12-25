import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { getContractAddress } from "viem";
import {
  Abi,
  AbiError,
  Address,
  Call,
  Contract,
  Erc20,
  Erc4626,
  Fn,
  Tx,
} from "../../../src/index.ts";
import { Eth } from "../../../src/rpc.ts";
import * as CompiledSilent from "../../fixtures/contracts/Silent.ts";
import * as CompiledToken from "../../fixtures/contracts/Token.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Counting from "../../harness/counting.ts";
import { deploy } from "../../harness/deploy.ts";
import { alice, bob, made, placed, send } from "./kit.ts";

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
  `${name}: it returned no data: there was no contract at ${at} before these calls`;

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
      // nor do the rules of the function
      const approve = Fn.rules(Erc20.approve, { sideEffects: false });
      const ruled = yield* Tx.simulate({ to: token, data: approve(bob, 1n) }, { from: alice });
      assert.deepStrictEqual(ruled.results, [true]);
    }),
  );

  it.effect("still says what the token refused", () =>
    Effect.gen(function* () {
      const token = yield* deploy(CompiledSilent);
      // an allowance goes from one amount to another through 0, as USDT has it
      const again = [Erc20(token).approve(bob, 1n), Erc20(token).approve(bob, 2n)];
      const failure = yield* Effect.flip(Tx.simulate(again, { from: alice }));
      assert.instanceOf(failure, Tx.Reverted);
      assert.strictEqual(failure.call, 1);
      assert.strictEqual(failure.reason._tag, "RevertUnknown");
      // a call that reverted returned nothing to read: no code is asked for it
      const counting = Counting.make();
      const poor = yield* Effect.flip(
        Tx.simulate(Erc20(token).transfer(bob, 1n), { from: bob }),
      ).pipe(counting.provide);
      assert.instanceOf(poor, Tx.Reverted);
      assert.deepStrictEqual(codesOf(counting), []);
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
      const alone = yield* Effect.flip(
        Tx.simulate(Erc20(NOBODY).approve(bob, 1n), { from: alice }),
      );
      assert.strictEqual(alone.message, missing("approve", NOBODY));
      // any other function has no such reading, and the message names both causes
      const others = [
        ["balanceOf", Erc20(NOBODY).balanceOf(bob)],
        ["deposit", Erc4626(NOBODY).deposit(1n, bob)],
      ] as const;
      for (const [name, call] of others) {
        const read = yield* Effect.flip(Tx.simulate(call, { from: alice }));
        assert.strictEqual(
          read.message,
          `${name}: it returned no data: there may be no contract at ${NOBODY}, or the one there does not return what the ABI says`,
        );
      }
    }),
  );

  it.effect("fails when the sender is the token, whose code the executor took the place of", () =>
    Effect.gen(function* () {
      const token = yield* deploy(CompiledSilent);
      // it holds nothing: neither transfer goes through
      const calls = [Erc20(token).transfer(bob, 999n), Erc20(token).transfer(bob, 1n)];
      for (const stateOverride of [undefined, { [token]: { code: CompiledSilent.runtime } }]) {
        const failure = yield* Effect.flip(
          Tx.simulate(calls, {
            from: token,
            method: "override",
            ...(stateOverride && { stateOverride }),
          }),
        );
        assert.strictEqual(
          failure.message,
          `transfer: it returned no data: a call to the sender, ${token}, does not run with \`method: "override"\`, where an executor takes its place. Simulate with \`method: "simulateV1"\``,
        );
      }
      for (const way of [{}, { method: "simulateV1" }] as const) {
        const failure = yield* Effect.flip(Tx.simulate(calls, { from: token, ...way }));
        assert.instanceOf(failure, Tx.Reverted);
      }
    }),
  );

  it.effect("fails for a token the list creates, and says when there was no contract", () =>
    Effect.gen(function* () {
      const nonce = yield* Eth.getTransactionCount(alice, "latest");
      const created = getContractAddress({ from: alice, nonce: BigInt(nonce) });
      const token = Address.makeUnsafe(created);
      const deployed = { data: CompiledSilent.creation };
      const failure = yield* Effect.flip(
        Tx.simulate([deployed, Erc20(token).approve(bob, 1n)], { from: alice }),
      );
      assert.strictEqual(failure.message, missing("approve", token));
    }),
  );

  it.effect("gives true for a contract that takes any call, and nothing for an empty address", () =>
    Effect.gen(function* () {
      const token = yield* deploy(CompiledSilent);
      const [stop, called] = [made(78), made(79)];
      const counting = Counting.make();
      const { results } = yield* Tx.simulate(
        [
          Erc20(stop).approve(bob, 1n),
          // no bytes from an address with no code, where nothing or bytes are expected
          { to: called, value: 1n },
          { to: called, data: mint(bob, 1n) },
          Erc20(token).approve(bob, 1n),
        ],
        // code that is only STOP
        { from: alice, stateOverride: placed({ [stop]: "0x00" }) },
      ).pipe(counting.provide);
      assert.deepStrictEqual(results, [true, "0x", undefined, true]);
      assert.deepStrictEqual(
        codesOf(counting).filter(([address]) => address !== alice),
        [[token, "latest"]],
      );
    }),
  );

  it.effect("takes the code of the state override, and asks at the block given", () =>
    Effect.gen(function* () {
      const token = yield* deploy(CompiledSilent);
      const counting = Counting.make();
      yield* Effect.gen(function* () {
        const silent = placed({ [NOBODY]: CompiledSilent.runtime });
        const there = yield* Tx.simulate(Erc20(NOBODY).approve(bob, 1n), {
          from: alice,
          stateOverride: silent,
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
        // piped around the simulation, both hold too
        const piped = yield* Tx.simulate(Erc20(NOBODY).approve(bob, 1n), { from: alice }).pipe(
          Call.stateOverride(silent),
        );
        assert.deepStrictEqual(piped.results, [true]);
        const pipedBefore = yield* Effect.flip(
          Tx.simulate(Erc20(token).approve(bob, 1n), { from: alice }).pipe(Call.block(0n)),
        );
        assert.strictEqual(pipedBefore.message, missing("approve", token));
        assert.lengthOf(codesOf(counting), 2);
        // an override that gives no code says nothing of it
        const rich = yield* Effect.flip(
          Tx.simulate(Erc20(NOBODY).approve(bob, 1n), {
            from: alice,
            stateOverride: { [NOBODY]: { balance: 1n } },
          }),
        );
        assert.strictEqual(rich.message, missing("approve", NOBODY));
      }).pipe(counting.provide);
    }),
  );

  it.effect("gives false for a token that returns false, and asks for no code", () =>
    Effect.gen(function* () {
      const refusing = made(80);
      // PUSH1 32, PUSH1 0, RETURN: a word of zeros, with no revert
      const stateOverride = placed({ [refusing]: "0x60206000f3" });
      const token = Erc20(refusing);
      const calls = [
        token.approve(bob, 1n),
        token.transfer(bob, 1n),
        token.transferFrom(alice, bob, 1n),
      ];
      const counting = Counting.make();
      yield* Effect.gen(function* () {
        for (const way of ways) {
          const { results } = yield* Tx.simulate(calls, { from: alice, stateOverride, ...way });
          assert.deepStrictEqual(results, [false, false, false]);
        }
        for (const call of calls) {
          const { results } = yield* Tx.simulate(call, { from: alice, stateOverride });
          assert.deepStrictEqual(results, [false]);
        }
      }).pipe(counting.provide);
      // the sender's, beside the executor's call
      assert.deepStrictEqual(codesOf(counting), [[alice, "latest"]]);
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
      yield* Tx.simulate(Erc20(token).approve(bob, 1n), { from: alice }).pipe(counting.provide);
      assert.lengthOf(counting.requests, 1);
    }),
  );
});
