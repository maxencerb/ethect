import { assert } from "@effect/vitest";
import { Effect } from "effect";
import {
  Abi,
  type Address,
  Call,
  Contract,
  Err,
  Ev,
  Fn,
  Signer,
  Tx,
  type _,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly, sendNow, setup } from "../tx/kit.ts";

// The program of `guides/contracts`, run as the page has it. Only what surrounds it differs:
// the node is the one of the harness, the key is anvil's first, and the token is the fixture.

// --- the page ---------------------------------------------------------------------------------

const Erc20 = Abi.parse([
  "function balanceOf(address owner) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
]);

// `erc20.ts`: the same contract, defined by hand.

class Transfer extends Ev.make("Transfer", {
  from: Abi.indexed(Abi.address), // `indexed`, as in the contract
  to: Abi.indexed(Abi.address),
  value: Abi.uint256,
}) {}

class InsufficientBalance extends Err.make("ERC20InsufficientBalance", {
  sender: Abi.address,
  balance: Abi.uint256,
  needed: Abi.uint256,
}) {}

const ByHand = Contract.make({
  balanceOf: Fn.view<[owner: _]>()("balanceOf", { inputs: [Abi.address], output: Abi.uint256 }),
  transfer: Fn.nonpayable<[to: _, amount: _]>()("transfer", {
    inputs: [Abi.address, Abi.uint256],
    output: Abi.bool,
  }),
  Transfer,
  InsufficientBalance,
});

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

  it.effect("erc20.ts: the three ways to define the contract build the same calls", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const address = token.name().to!;
      // from the JSON ABI a compiler writes
      const FromJson = Abi.fromJson(TokenCode.abi);
      const balances = yield* Effect.all([
        Erc20.at(address).balanceOf(alice),
        FromJson.at(address).balanceOf(alice),
        ByHand.at(address).balanceOf(alice),
      ]);
      assert.deepStrictEqual(balances, [1000n, 1000n, 1000n]);
      const calls = yield* Effect.forEach(
        [
          Erc20.at(address).transfer(bob, 1n),
          FromJson.at(address).transfer(bob, 1n),
          ByHand.at(address).transfer(bob, 1n),
        ],
        Call.encode,
      );
      assert.deepStrictEqual(calls[0], calls[1]);
      assert.deepStrictEqual(calls[0], calls[2]);
    }),
  );

  it.effect("a read, now and at a past block", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const address = token.name().to!;
      const minted = yield* Eth.blockNumber();
      yield* sendNow(alice, token.transfer(bob, 300n));
      const balances = (token: Address.Address, owner: Address.Address, block: bigint) =>
        Effect.gen(function* () {
          const now = yield* ByHand.at(token).balanceOf(owner);
          // `Call.read` is the same read, with options: a past block, a sender
          const before = yield* Call.read(ByHand.at(token).balanceOf(owner), { block });
          return now - before;
        });
      assert.strictEqual(yield* balances(address, alice, minted), -300n);
    }),
  );

  it.effect("a transfer of more than the balance fails with the error of the token", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const pay = (token: Address.Address, to: Address.Address, amount: bigint) =>
        Tx.send(ByHand.at(token).transfer(to, amount)).pipe(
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
});
