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
import { Token as Fixture } from "../contract/definitions.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly, sendNow, setup } from "../tx/kit.ts";

// Programs from `guides/contracts` and `guides/write-contract`. Only the test environment
// differs: the node is the one of the harness, the key is anvil's first, the token is the
// fixture, and the oracle is the fixture `Probe`, which declares what the page's does.

// --- the page ---------------------------------------------------------------------------------

// "Handle a revert". The standard declares no error. This adds the one the token reverts with.
const Token = Contract.extend(
  Erc20,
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

// "Update a custom contract"
const update = (oracle: Address.Address, next: bigint) =>
  Effect.gen(function* () {
    const receipt = yield* Tx.send({ to: oracle, data: Oracle.set(next) });
    // the event, under its name in the same record
    const [set] = Ev.decode(Oracle.Set, receipt.logs);
    // the value it holds now
    const value = yield* Call.read({ to: oracle, data: Oracle.value() });
    return { sender: set?.sender, value };
  });

// "Extend a standard". ERC-20, a function this token adds, and an error it reverts with.
const Mintable = Contract.extend(
  Erc20,
  Abi.parse([
    "function mint(address to, uint256 value)",
    "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  ]),
);

// --- what surrounds it ------------------------------------------------------------------------

anvil("guides/contracts", (it) => {
  it.effect("balance.ts: reads the owner's token balance without a signer", () =>
    Effect.gen(function* () {
      const { token, alice } = yield* setup;
      const call = { to: token, data: Erc20.balanceOf(alice) };
      assert.strictEqual(yield* Call.read(call), 1000n);
    }),
  );

  it.effect("transfer.ts: reads a balance, sends half of it, and decodes the transfer", () =>
    Effect.gen(function* () {
      const fixture = yield* setup;
      // Use the fixture token and recipient instead of mainnet and RECIPIENT.
      const TOKEN = fixture.token;
      const TO = fixture.bob;

      const program = Effect.gen(function* () {
        const me = yield* Signer.address;
        // A read: the function's data, at the address of the token. `Call.read` reads it.
        const balance = yield* Call.read({ to: TOKEN, data: Erc20.balanceOf(me) });
        // A write: the same shape. `Tx.send` signs it, sends it and waits for its block.
        const receipt = yield* Tx.send({ to: TOKEN, data: Erc20.transfer(TO, balance / 2n) });
        // The logs of the receipt, decoded with the event of the standard.
        const [transfer] = Ev.decode(Erc20.Transfer, receipt.logs);
        return { balance, sent: transfer?.value, block: receipt.blockNumber };
      });

      const result = yield* program;
      assert.deepStrictEqual([result.balance, result.sent], [1000n, 500n]);
      assert.strictEqual(result.block, yield* Eth.blockNumber());
      assert.strictEqual(yield* Call.read({ to: TOKEN, data: Erc20.balanceOf(fixture.bob) }), 500n);
      assert.strictEqual(
        yield* Call.read({ to: TOKEN, data: Erc20.balanceOf(fixture.alice) }),
        500n,
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a function gives data: the same data at two tokens is two calls", () =>
    Effect.gen(function* () {
      const { alice, token } = yield* setup;
      const other = yield* deploy(TokenCode);
      yield* sendNow(alice, { to: other, data: Fixture.mint(alice, 7n) });
      const [USDC, DAI, ME] = [token, other, alice];

      // The function and its arguments, `{ fn, args }`: no address, no request.
      const data = Erc20.balanceOf(ME);
      // Two calls: the same data, at two tokens.
      const usdc = { to: USDC, data };
      const dai = { to: DAI, data };

      assert.deepStrictEqual(Object.keys(data).sort(), ["args", "fn"]);
      assert.strictEqual(data.fn, Erc20.balanceOf);
      assert.deepStrictEqual(data.args, [ME]);
      assert.deepStrictEqual(yield* Call.all([usdc, dai]), [1000n, 7n]);
      // the bytes, with no node: the selector of `balanceOf(address)`, then the owner
      assert.match(yield* Fn.encode(data), /^0x70a08231/);
    }),
  );

  it.effect("oracle.ts: the three ways to describe a contract build the same calls", () =>
    Effect.gen(function* () {
      const { alice } = yield* setup;
      const oracle = yield* deploy(ProbeCode);
      // from the JSON ABI a compiler writes
      const FromJson = Abi.fromJson(ProbeCode.abi);
      const calls = yield* Effect.forEach(
        [
          { to: oracle, data: Oracle.set(7n) },
          { to: oracle, data: FromJson.set(7n) },
          { to: oracle, data: ByHand.set(7n) },
        ],
        Call.encode,
      );
      assert.deepStrictEqual(calls[0], calls[1]);
      assert.deepStrictEqual(calls[0], calls[2]);

      // a write, its event, and the read that sees it, as the page has them
      assert.deepStrictEqual(yield* update(oracle, 7n), { sender: alice, value: 7n });
      // the event by hand decodes the same log, as an instance of its class
      const receipt = yield* Tx.send({ to: oracle, data: ByHand.set(8n) });
      const [byHand] = Ev.decode(Set, receipt.logs);
      assert.isTrue(byHand instanceof Set);
      assert.deepStrictEqual([byHand?.sender, byHand?.value], [alice, 8n]);
      assert.deepStrictEqual(
        yield* Call.all([
          { to: oracle, data: Oracle.value() },
          { to: oracle, data: FromJson.value() },
          { to: oracle, data: ByHand.value() },
        ]),
        [8n, 8n, 8n],
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a read, now and at a past block", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const minted = yield* Eth.blockNumber();
      yield* sendNow(alice, { to: token, data: Erc20.transfer(bob, 300n) });
      const balances = (token: Address.Address, owner: Address.Address, block: bigint) =>
        Effect.gen(function* () {
          const call = { to: token, data: Erc20.balanceOf(owner) };
          const now = yield* Call.read(call);
          // The same call, with options: a past block, a sender
          const before = yield* Call.read(call, { block });
          return now - before;
        });
      assert.strictEqual(yield* balances(token, alice, minted), -300n);
    }),
  );

  it.effect("a transfer of more than the balance fails with the error of the token", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const pay = (token: Address.Address, to: Address.Address, amount: bigint) =>
        Tx.send({ to: token, data: Token.transfer(to, amount) }).pipe(
          Effect.map((receipt) => `Sent in block ${receipt.blockNumber}`),
          // The token reverted with its own error: the reason, with typed fields.
          Effect.catchReason("TxReverted", "ERC20InsufficientBalance", (reason) =>
            Effect.succeed(`You hold ${reason.balance} and need ${reason.needed}`),
          ),
        );
      const sent = yield* Eth.getTransactionCount(alice, "pending");
      assert.strictEqual(yield* pay(token, bob, 2000n), "You hold 1000 and need 2000");
      // found while the gas was estimated: nothing was sent
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), sent);
      assert.match(yield* pay(token, bob, 1000n), /^Sent in block \d+$/);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the standard alone declares no error: the same revert is not typed", () =>
    Effect.gen(function* () {
      const { bob, token } = yield* setup;
      const reason = yield* Tx.send({ to: token, data: Erc20.transfer(bob, 2000n) }).pipe(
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
      // the function the token adds
      yield* Tx.send({ to: token, data: Mintable.mint(bob, 5n) });
      // the functions of the standard are there, and fail with the error that was added
      assert.strictEqual(yield* Call.read({ to: token, data: Mintable.balanceOf(bob) }), 5n);
      const needed = yield* Tx.send({ to: token, data: Mintable.transfer(bob, 2000n) }).pipe(
        Effect.as(0n),
        Effect.catchReason("TxReverted", "ERC20InsufficientBalance", (reason) =>
          Effect.succeed(reason.needed),
        ),
      );
      assert.strictEqual(needed, 2000n);
    }).pipe(Effect.provide(Alice), quickly),
  );
});
