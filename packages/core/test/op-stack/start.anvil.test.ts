import { assert } from "@effect/vitest";
import { Effect } from "effect";
import type { Log } from "viem";
import { getWithdrawals } from "viem/op-stack";
import { base } from "../../src/chains.ts";
import { type Address, Contract, Abi, Erc20, Ev, Fn, Transport, Tx } from "../../src/index.ts";
import { MessagePassed, Withdrawal } from "../../src/op-stack.ts";
import type { Receipt } from "../../src/rpc.ts";
import { alice, impersonating, local } from "./kit.ts";

// The first step of a withdrawal, on an anvil with the contracts of Base: its message passer,
// its bridge and one of its tokens.

const TO = "0x3d1f8c5b7a2e4960b8d7c6e5f4a39281706f5e4d" as Address.Address;

/** What viem reads of the withdrawals of a receipt, under the names of this library. */
const byViem = ({ logs }: Receipt.Receipt) =>
  getWithdrawals({ logs: logs as unknown as Array<Log> }).map(({ withdrawalHash, ...rest }) => ({
    ...rest,
    hash: withdrawalHash,
  }));

const messageOf = ({
  nonce,
  sender,
  target,
  value,
  gasLimit,
  data,
  hash,
}: Withdrawal.Withdrawal) => ({ nonce, sender, target, value, gasLimit, data, hash });

const lower = <A>(value: A): A =>
  JSON.parse(
    JSON.stringify(value, (_, item) =>
      typeof item === "bigint" ? `${item}n` : item,
    ).toLowerCase(),
  );

local(
  "ether and a call: each is a withdrawal of the receipt that started it",
  Effect.gen(function* () {
    const sent = yield* Tx.send(Withdrawal.ether({ to: TO, value: 5n })).pipe(Transport.on(base));
    // its receipt twice, as a wallet can give it for a batch, is one withdrawal
    const twice = { logs: [...sent.logs, ...sent.logs] };
    const [ether, ...more] = yield* Withdrawal.of(base, twice).pipe(Transport.on(base));
    assert.deepStrictEqual(more, []);
    assert.include(ether, {
      chainId: 8453,
      sourceId: 1,
      portal: base.opStack.portal,
      transactionHash: sent.transactionHash,
      blockNumber: sent.blockNumber,
      sender: alice.address,
      target: TO,
      value: 5n,
      gasLimit: 100_000n,
      data: "0x",
    });
    assert.deepStrictEqual(lower([messageOf(ether!)]), lower(byViem(sent)));

    const calling = yield* Tx.send(
      Withdrawal.ether({ to: TO, value: 0n, data: "0x1234", gas: 150_000n }),
    ).pipe(Transport.on(base));
    const [call] = yield* Withdrawal.of(base, calling).pipe(Transport.on(base));
    assert.include(call, { data: "0x1234", gasLimit: 150_000n, value: 0n });
    assert.strictEqual(call!.nonce, ether!.nonce + 1n);
    assert.deepStrictEqual(lower([messageOf(call!)]), lower(byViem(calling)));
  }),
);

local(
  "a token: the bridge burns it, with no allowance",
  Effect.gen(function* () {
    const CBETH = "0x2ae3f1ec7f1f5012cfeab0185bfc7aa3cf0dec22" as Address.Address;
    const bridge = "0x4200000000000000000000000000000000000010" as Address.Address;
    const Minted = Contract.make({
      mint: Fn.nonpayable()("mint", { inputs: [Abi.address, Abi.uint256] }),
    });
    yield* impersonating(base, bridge, Minted(CBETH).mint(alice.address, 1_000n));

    const sent = yield* Tx.send(Withdrawal.erc20({ token: CBETH, to: TO, amount: 400n })).pipe(
      Transport.on(base),
    );
    assert.strictEqual(yield* Erc20(CBETH).balanceOf(alice.address).pipe(Transport.on(base)), 600n);
    const [withdrawal] = yield* Withdrawal.of(base, sent).pipe(Transport.on(base));
    // it is a message from the messenger of the L2 to the one of the L1
    assert.strictEqual(withdrawal!.sender, "0x4200000000000000000000000000000000000007");
    assert.strictEqual(withdrawal!.target, "0x866e82a600a1414e583f7f13623f1ac5d58b0afa");
    assert.deepStrictEqual(lower([messageOf(withdrawal!)]), lower(byViem(sent)));

    // its hash lost, it is found by who sent it, as one of ether is
    const other = yield* Tx.send(Withdrawal.ether({ to: TO, value: 5n })).pipe(Transport.on(base));
    const findAll = (sender: Address.Address) =>
      Effect.gen(function* () {
        const { blockNumber: fromBlock } = sent;
        const found = yield* Ev.logs(MessagePassed, { args: { sender }, fromBlock });
        return yield* Withdrawal.of(base, { logs: found.map(({ log }) => log) });
      }).pipe(Transport.on(base));
    assert.deepStrictEqual(yield* findAll(withdrawal!.sender), [withdrawal!]);
    const [ether, ...more] = yield* findAll(alice.address);
    assert.deepStrictEqual(more, []);
    assert.strictEqual(ether!.transactionHash, other.transactionHash);
    const moved = Withdrawal.describe(withdrawal!);
    assert(moved._tag === "Token");
    assert.strictEqual(moved.from, alice.address);
  }),
);
