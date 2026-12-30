/** Why a deployment through the factory reverted: the factory never says it. */
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Address, Call, Deploy, Err, type Hash, Hex, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Probe } from "../contract/definitions.ts";
import * as HookCode from "../fixtures/contracts/Hook.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import * as TreasuryCode from "../fixtures/contracts/Treasury.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import * as Refusing from "../harness/refusing.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly, sendNow } from "../tx/kit.ts";

const deployHook = Deploy.fromJson(HookCode.abi, HookCode.creation);
const deployTreasury = Deploy.fromJson(TreasuryCode.abi, TreasuryCode.creation);
const deployProbe = Deploy.fromJson(ProbeCode.abi, ProbeCode.creation);

const saltOf = (index: number) => Hex.padStart(`0x${index.toString(16).padStart(2, "0")}`, 32);
const salt = saltOf(1);
const other = `0x${"0e".repeat(20)}` as Address.Address;

/** The reason of a revert, or the failure itself when it is none. */
const reasonOf = <E>(error: E) => (error instanceof Tx.Reverted ? error.reason : error);

const first = Effect.map(Eth.accounts(), ([account]) => account!);

/** A treasury that asks `probe` for the highest cap. */
const capped = (cap: bigint, probe: Address.Address) =>
  deployTreasury("Main", other, cap, probe).pipe(Deploy.deterministic(salt));

const probing = deployProbe().pipe(Tx.send, Effect.flatMap(Deploy.deployed));

/** Sent with its gas set, so that nothing is estimated: it goes out, and reverts in its block. */
const gas = { fields: { gas: 3_000_000n } };
const outOf = (pending: Tx.Pending, call: Call.Call<any, any>) =>
  Tx.wait(pending, { errors: Err.of([call]) }).pipe(Effect.flip, Effect.map(reasonOf));

/** Both sent while the node mines nothing, then mined in one block, in that order. */
const inOneBlock = (calls: readonly [Call.Call<any, any>, Call.Call<any, any>]) =>
  Effect.gen(function* () {
    yield* Anvil.setAutomine(false);
    const pending = [yield* Tx.submit(calls[0], gas), yield* Tx.submit(calls[1], gas)] as const;
    yield* Anvil.mine();
    yield* Anvil.setAutomine(true);
    return pending;
  });

/** What the last request pretends of each account: here, of the factory alone. */
const overridesOf = ({ requests }: ReturnType<typeof Counting.make>) =>
  Object.values((requests.at(-1)!.params as ReadonlyArray<object>)[2]!);

anvil("Deploy: the reason is the one the constructor gave", (it) => {
  /** A hook whose address ends as it has to, and the same one where it does not. */
  const hooks = (origin: Address.Address, sender: Address.Address, manager: Address.Address) =>
    Effect.gen(function* () {
      const placed = yield* Effect.forEach(Array.from({ length: 200 }), (_, index) => {
        const hook = deployHook(7, origin, sender, manager).pipe(
          Deploy.deterministic(saltOf(index)),
        );
        return Effect.map(Deploy.address(hook), (at) => ({ hook, at }));
      });
      const right = placed.find(({ at }) => at.endsWith("7"))!;
      const wrong = placed.find(({ at }) => !at.endsWith("7"))!;
      return { right, wrong };
    });

  it.effect("its address, its sender and the origin are those of the deployment", () =>
    Effect.gen(function* () {
      const alice = yield* first;
      const failing = (hook: Call.Write<any, any, any>) =>
        Effect.all([
          Tx.send(hook).pipe(Effect.flip, Effect.map(reasonOf)),
          Tx.simulate(hook, { from: alice }).pipe(Effect.flip, Effect.map(reasonOf)),
          // after another call: eth_simulateV1
          Tx.simulate([{ to: other, value: 1n }, hook], { from: alice }).pipe(
            Effect.flip,
            Effect.map(reasonOf),
          ),
        ]);
      const { right, wrong } = yield* hooks(alice, Deploy.factory, Address.zero);
      for (const reason of yield* failing(right.hook)) {
        assert.propertyVal(reason, "_tag", "ManagerIsZero");
      }
      for (const reason of yield* failing(wrong.hook)) {
        assert.propertyVal(reason, "_tag", "WrongAddress");
        assert.propertyVal(reason, "at", wrong.at);
      }
      const from = yield* hooks(alice, alice, other);
      for (const reason of yield* failing(from.right.hook)) {
        assert.propertyVal(reason, "_tag", "WrongSender");
        assert.propertyVal(reason, "sender", Deploy.factory);
      }
      const origin = yield* hooks(other, Deploy.factory, other);
      for (const reason of yield* failing(origin.right.hook)) {
        assert.propertyVal(reason, "_tag", "WrongOrigin");
        assert.propertyVal(reason, "origin", alice);
      }
      // and with nothing wrong, it is deployed where it says
      const good = yield* hooks(alice, Deploy.factory, other);
      yield* Tx.send(good.right.hook);
      assert.strictEqual(yield* Deploy.find(good.right.hook), good.right.at);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the code that tells answers as the factory does for a deployment that works", () =>
    Effect.gen(function* () {
      const counting = Counting.make();
      const alice = yield* first;
      yield* Tx.simulate(capped(0n, Address.zero), { from: alice }).pipe(
        counting.provide,
        Effect.flip,
      );
      const [{ code }] = overridesOf(counting) as [{ readonly code: Hex.Hex }];
      assert.match(code, /^0x([0-9a-f]{2}){41}$/);
      const { to, data, value } = yield* Call.encode(
        deployTreasury("Main", other, 100n, Address.zero).pipe(
          Tx.value(7n),
          Deploy.deterministic(salt),
        ),
      );
      const request = { from: alice, to: to!, data, value };
      const real = yield* Eth.call(request, "latest");
      assert.strictEqual(real.length, 42);
      assert.strictEqual(yield* Eth.call(request, "latest", { [Deploy.factory]: { code } }), real);
    }),
  );

  it.effect("a revert of the constructor at another address is not taken for its own", () =>
    Effect.gen(function* () {
      // it reverts with nothing where its address ends with 7, and with 32 bytes anywhere else
      const fussy = Deploy.make("0x30600f16600714600f5760206000fd5b60006000fd");
      const from = yield* first;
      const reasonAt = (ends: boolean) =>
        Effect.gen(function* () {
          for (let index = 0; ; index++) {
            const deployment = fussy().pipe(Deploy.deterministic(saltOf(index)));
            if ((yield* Deploy.address(deployment)).endsWith("7") !== ends) continue;
            return reasonOf(yield* Effect.flip(Tx.simulate(deployment, { from })));
          }
        });
      assert.propertyVal(yield* reasonAt(false), "data", `0x${"00".repeat(32)}`);
      assert.propertyVal(yield* reasonAt(true), "data", "0x");
    }),
  );

  it.effect("a node that takes no state override leaves the reason unknown", () =>
    Effect.gen(function* () {
      const reason = yield* capped(0n, Address.zero).pipe(
        Tx.send,
        Refusing.over({ stateOverrides: true }),
        Effect.flip,
        Effect.map(reasonOf),
      );
      assert.propertyVal(reason, "_tag", "RevertUnknown");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the state and the block of a simulation are those the reason is read on", () =>
    Effect.gen(function* () {
      const alice = yield* first;
      const probe = yield* probing;
      yield* Tx.send(Probe(probe).set(10n));
      const block = yield* Eth.blockNumber();
      yield* Tx.send(Probe(probe).set(100n));
      const pay = { to: other, value: 1n };
      const mostOf = (options: Tx.SimulateOptions) => (calls: ReadonlyArray<Call.Call<any, any>>) =>
        Tx.simulate(calls, { from: alice, ...options }).pipe(
          Effect.flip,
          Effect.map((error) => {
            const reason = reasonOf(error);
            assert.propertyVal(reason, "_tag", "CapTooHigh");
            return (reason as unknown as { readonly most: bigint }).most;
          }),
        );
      const refused = [[capped(50n, probe)], [pay, capped(50n, probe)]];
      // the highest cap was 10 then, and it is 100 since
      assert.deepStrictEqual(yield* Effect.forEach(refused, mostOf({ block })), [10n, 10n]);
      const slot = Hex.padStart("0x00", 32);
      const stateOverride = { [probe]: { stateDiff: { [slot]: Hex.padStart("0x28", 32) } } };
      assert.deepStrictEqual(yield* Effect.forEach(refused, mostOf({ stateOverride })), [40n, 40n]);
      // an estimate reads it there too, for an account that cannot pay
      const poor = { from: `0x${"9d".repeat(20)}` as Address.Address };
      const error = yield* Tx.estimate([pay, capped(50n, probe)], poor).pipe(
        Call.stateOverride(stateOverride),
        Effect.flip,
      );
      assert.propertyVal(reasonOf(error), "_tag", "CapTooHigh");
      assert.propertyVal(reasonOf(error), "most", 40n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("sent after a call it depends on: the reason counts that call", () =>
    Effect.gen(function* () {
      const probe = yield* probing;
      const error = yield* Tx.send([Probe(probe).set(50n), capped(51n, probe)]).pipe(Effect.flip);
      assert.strictEqual(error instanceof Tx.Reverted && error.call, 1);
      assert.propertyVal(reasonOf(error), "_tag", "CapTooHigh");
      assert.propertyVal(reasonOf(error), "most", 50n);
      assert.strictEqual(yield* Probe(probe).value(), 0n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the ether a program gives the factory is there, unless it is less than was sent", () =>
    Effect.gen(function* () {
      const large = Deploy.make("0x620100015ff3", { payable: true });
      const balanceOf = (value: bigint) =>
        Effect.gen(function* () {
          const counting = Counting.make();
          const deployment = large().pipe(Tx.value(value), Deploy.deterministic(salt));
          const error = yield* Tx.simulate(deployment, {
            from: yield* first,
            stateOverride: { [Deploy.factory]: { balance: 1000n, nonce: 9 } },
          }).pipe(counting.provide, Effect.flip);
          assert.include(String(error), "CreateContractSizeLimit");
          // the init code alone, from the account that runs it: the factory
          const [creation] = counting.requests.at(-1)!.params as ReadonlyArray<{ from: string }>;
          assert.strictEqual(creation!.from.toLowerCase(), Deploy.factory);
          return overridesOf(counting);
        });
      assert.deepStrictEqual(yield* balanceOf(5n), [{ balance: "0x3e8", nonce: "0x9" }]);
      assert.deepStrictEqual(yield* balanceOf(2000n), [{ balance: "0x7d0", nonce: "0x9" }]);
    }),
  );
});

anvil("Deploy: a deployment that reverted in its block", (it) => {
  it.effect("sent by another in the same block, before it: AlreadyDeployed", () =>
    Effect.gen(function* () {
      const deployment = capped(5n, Address.zero);
      const [, second] = yield* inOneBlock([deployment, deployment]);
      const reason = yield* outOf(second, deployment);
      assert.propertyVal(reason, "_tag", "AlreadyDeployed");
      assert.propertyVal(reason, "at", yield* Deploy.address(deployment));
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("twice in one list", () =>
    Effect.gen(function* () {
      const deployment = capped(5n, Address.zero);
      const error = yield* Tx.send([deployment, deployment], gas).pipe(Effect.flip);
      assert.propertyVal(reasonOf(error), "_tag", "AlreadyDeployed");
      assert.strictEqual(error instanceof Tx.Reverted && error.call, 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("twice in one list, the salt and the bytecode in another case", () =>
    Effect.gen(function* () {
      const upper = (hex: string) => `0x${hex.slice(2).toUpperCase()}`;
      const lower = saltOf(0xabcdef);
      const loud = Deploy.fromJson(TreasuryCode.abi, upper(TreasuryCode.creation));
      const same = [
        deployTreasury("Main", other, 5n, Address.zero).pipe(Deploy.deterministic(lower)),
        loud("Main", other, 5n, Address.zero).pipe(Deploy.deterministic(upper(lower) as Hex.Hex)),
      ] as const;
      assert.strictEqual(yield* Deploy.address(same[0]), yield* Deploy.address(same[1]));
      // simulated first: once the list is sent, the node has code there and says it alone
      const simulated = yield* Tx.simulate(same).pipe(Effect.flip);
      assert.propertyVal(reasonOf(simulated), "_tag", "AlreadyDeployed");
      const error = yield* Tx.send(same, gas).pipe(Effect.flip);
      assert.propertyVal(reasonOf(error), "_tag", "AlreadyDeployed");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("for what its block changed before it, and no contract there: likely", () =>
    Effect.gen(function* () {
      const probe = yield* probing;
      yield* Tx.send(Probe(probe).set(100n));
      const deployment = capped(50n, probe);
      const [, second] = yield* inOneBlock([Probe(probe).set(10n), deployment]);
      const counting = Counting.make();
      const reason = yield* outOf(second, deployment).pipe(counting.provide);
      assert(reason instanceof Tx.Unexplained);
      assert.strictEqual(reason.replay, "inconclusive");
      // the constructor passes before the block, and says why after it
      assert.propertyVal(reason.likely, "_tag", "CapTooHigh");
      assert.propertyVal(reason.likely, "most", 10n);
      // twice as it was sent, and twice with a factory that tells
      assert.strictEqual(counting.count("eth_call"), 4);
      assert.strictEqual(counting.count("eth_getCode"), 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the reason is that of its block, whatever was deployed since", () =>
    Effect.gen(function* () {
      const alice = yield* first;
      const probe = yield* probing;
      const deployment = capped(50n, probe);
      const pending = yield* Tx.submit(deployment, gas);
      const [hash] = pending._tag === "Transactions" ? pending.hashes : [];
      yield* Effect.repeat(Eth.getTransactionReceipt(hash as Hash.Hash), {
        until: (receipt) => receipt !== null,
      });
      yield* sendNow(alice, Probe(probe).set(60n));
      yield* sendNow(alice, deployment);
      yield* Deploy.find(deployment);
      const reason = yield* outOf(pending, deployment);
      assert.propertyVal(reason, "_tag", "CapTooHigh");
      assert.propertyVal(reason, "most", 0n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("for the ether it was sent", () =>
    Effect.gen(function* () {
      const deployment = capped(5n, Address.zero).pipe(Tx.value(6n));
      const reason = yield* outOf(yield* Tx.submit(deployment, gas), deployment);
      assert.propertyVal(reason, "_tag", "AboveCap");
      assert.propertyVal(reason, "sent", 6n);
    }).pipe(Effect.provide(Alice), quickly),
  );
});
