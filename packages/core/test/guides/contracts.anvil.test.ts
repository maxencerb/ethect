import { assert } from "@effect/vitest";
import { Effect } from "effect";
import {
  Abi,
  type Address,
  Call,
  Contract,
  Erc20,
  Err,
  Ev,
  Fn,
  Signer,
  Tx,
  type _,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly, sendNow, setup } from "../tx/kit.ts";

// The programs of `guides/contracts`, run as the page has them. Only what surrounds them
// differs: the node is the one of the harness, the key is anvil's first, the token is the
// fixture, and the oracle is the fixture `Probe`, which declares what the page's does.

// --- the page ---------------------------------------------------------------------------------

// "Write". The standard declares no error. This adds the one the token reverts with.
const Token = Erc20.extend(
  Abi.parse(["error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)"]),
);

// `oracle.ts`. From its signatures, as you would write them in Solidity.
const Oracle = Abi.parse([
  "function value() view returns (uint256)",
  "function set(uint256 next) returns (uint256 previous)",
  "event Set(address indexed sender, uint256 value)",
  "error Failed(address sender, uint256 value)",
]);

// By hand, the same contract is longer, and its arguments have names.
class Set extends Ev.make("Set", {
  sender: Abi.indexed(Abi.address), // `indexed`, as in the contract
  value: Abi.uint256,
}) {}
class Failed extends Err.make("Failed", { sender: Abi.address, value: Abi.uint256 }) {}

const ByHand = Contract.make({
  value: Fn.view()("value", { inputs: [], output: Abi.uint256 }),
  set: Fn.nonpayable<[next: _]>()("set", { inputs: [Abi.uint256], output: Abi.uint256 }),
  Set,
  Failed,
});

// "Extend a standard". ERC-20, a function this token adds, and an error it reverts with.
const Mintable = Erc20.extend(
  Abi.parse([
    "function mint(address to, uint256 value)",
    "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  ]),
);

// --- what surrounds it ------------------------------------------------------------------------

anvil("guides/contracts", (it) => {
  it.effect("transfer.ts: reads a balance, sends half of it, and decodes the transfer", () =>
    Effect.gen(function* () {
      const fixture = yield* setup;
      // The page writes both as constants: here they are the fixture's.
      const TOKEN = fixture.token.name().to!;
      const TO = fixture.bob;
      const token = Erc20.at(TOKEN);

      const program = Effect.gen(function* () {
        const me = yield* Signer.address;
        // A read: the call is the effect of reading it.
        const balance = yield* token.balanceOf(me);
        // A write: the call is plain data. `Tx.send` signs it, sends it and waits for its block.
        const receipt = yield* Tx.send(token.transfer(TO, balance / 2n));
        // The logs of the receipt, decoded with the event of the contract.
        const [transfer] = Ev.decode(Erc20.ev.Transfer, receipt.logs);
        return { balance, sent: transfer?.value, block: receipt.blockNumber };
      });

      const result = yield* program;
      assert.deepStrictEqual([result.balance, result.sent], [1000n, 500n]);
      assert.strictEqual(result.block, yield* Eth.blockNumber());
      assert.strictEqual(yield* token.balanceOf(fixture.bob), 500n);
      assert.strictEqual(yield* token.balanceOf(fixture.alice), 500n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("oracle.ts: the three ways to describe a contract build the same calls", () =>
    Effect.gen(function* () {
      const { alice } = yield* setup;
      const oracle = yield* deploy(ProbeCode);
      // from the JSON ABI a compiler writes
      const FromJson = Abi.fromJson(ProbeCode.abi);
      const calls = yield* Effect.forEach(
        [Oracle.at(oracle).set(7n), FromJson.at(oracle).set(7n), ByHand.at(oracle).set(7n)],
        Call.encode,
      );
      assert.deepStrictEqual(calls[0], calls[1]);
      assert.deepStrictEqual(calls[0], calls[2]);

      // a write, its event by both definitions, and the read that sees it
      const receipt = yield* Tx.send(Oracle.at(oracle).set(7n));
      const [parsed] = Ev.decode(Oracle.ev.Set, receipt.logs);
      const [byHand] = Ev.decode(Set, receipt.logs);
      assert.deepStrictEqual([parsed?.sender, parsed?.value], [alice, 7n]);
      assert.isTrue(byHand instanceof Set);
      assert.deepStrictEqual([byHand?.sender, byHand?.value], [alice, 7n]);
      assert.deepStrictEqual(
        yield* Effect.all([
          Oracle.at(oracle).value(),
          FromJson.at(oracle).value(),
          ByHand.at(oracle).value(),
        ]),
        [7n, 7n, 7n],
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a read, now and at a past block", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const address = token.name().to!;
      const minted = yield* Eth.blockNumber();
      yield* sendNow(alice, token.transfer(bob, 300n));
      const balances = (token: Address.Address, owner: Address.Address, block: bigint) =>
        Effect.gen(function* () {
          const now = yield* Erc20.at(token).balanceOf(owner);
          // `Call.read` is the same read, with options: a past block, a sender
          const before = yield* Call.read(Erc20.at(token).balanceOf(owner), { block });
          return now - before;
        });
      assert.strictEqual(yield* balances(address, alice, minted), -300n);
    }),
  );

  it.effect("a transfer of more than the balance fails with the error of the token", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const pay = (token: Address.Address, to: Address.Address, amount: bigint) =>
        Tx.send(Token.at(token).transfer(to, amount)).pipe(
          Effect.map((receipt) => `Sent in block ${receipt.blockNumber}`),
          // The token reverted with its own error: the reason, with typed fields.
          Effect.catchReason("TxReverted", "ERC20InsufficientBalance", (reason) =>
            Effect.succeed(`You hold ${reason.balance} and need ${reason.needed}`),
          ),
        );
      const address = token.name().to!;
      const sent = yield* Eth.getTransactionCount(alice, "pending");
      assert.strictEqual(yield* pay(address, bob, 2000n), "You hold 1000 and need 2000");
      // found while the gas was estimated: nothing was sent
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), sent);
      assert.match(yield* pay(address, bob, 1000n), /^Sent in block \d+$/);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the standard alone declares no error: the same revert is not typed", () =>
    Effect.gen(function* () {
      const { bob, token } = yield* setup;
      const address = token.name().to!;
      const reason = yield* Tx.send(Erc20.at(address).transfer(bob, 2000n)).pipe(
        // @ts-expect-error `Erc20` has no error of that name to catch
        Effect.catchReason("TxReverted", "ERC20InsufficientBalance", () => Effect.void),
        Effect.catchTag("TxReverted", (error) => Effect.succeed(error.reason._tag)),
      );
      assert.strictEqual(reason, "RevertUnknown");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("an extended standard: what the token adds, and its error on every function", () =>
    Effect.gen(function* () {
      const { bob, token } = yield* setup;
      const mintable = Mintable.at(token.name().to!);
      // the function the token adds
      yield* Tx.send(mintable.mint(bob, 5n));
      // the functions of the standard are there, and fail with the error that was added
      assert.strictEqual(yield* mintable.balanceOf(bob), 5n);
      const needed = yield* Tx.send(mintable.transfer(bob, 2000n)).pipe(
        Effect.as(0n),
        Effect.catchReason("TxReverted", "ERC20InsufficientBalance", (reason) =>
          Effect.succeed(reason.needed),
        ),
      );
      assert.strictEqual(needed, 2000n);
    }).pipe(Effect.provide(Alice), quickly),
  );
});
