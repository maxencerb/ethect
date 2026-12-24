import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { createPublicClient, custom, encodeFunctionData, erc20Abi } from "viem";
import { base as viemBase } from "viem/chains";
import { publicActionsL2 } from "viem/op-stack";
import { base } from "../../src/chains.ts";
import { type Address, type Call, Erc20, Transport, type Tx } from "../../src/index.ts";
import { Fee, GasPriceOracle } from "../../src/op-stack.ts";
import { Anvil } from "../../src/rpc.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { Token } from "../contract/definitions.ts";
import { deploy } from "../harness/deploy.ts";
import * as Counting from "../harness/counting.ts";
import { sendNow } from "../tx/kit.ts";
import { alice, answering, bob, local } from "./kit.ts";

// What a transaction would cost, asked of the real GasPriceOracle of Base and of viem.

/** viem's actions of the L2, over the node of Base in context. */
const viem = Effect.map(Transport.Transport, ({ request }) =>
  createPublicClient({
    chain: viemBase,
    transport: custom({
      request: ({ method, params = [] }) => Effect.runPromise(request(method, params)),
    }),
  }).extend(publicActionsL2()),
);

/** The contract that holds what the L2 knows of the L1, and what its operator asks for. */
const L1_BLOCK = "0x4200000000000000000000000000000000000015" as Address.Address;
const OPERATOR_SLOT = `0x${"08".padStart(64, "0")}` as const;

local(
  "Fee.estimate gives the fees viem does, for ether and for a call, with an operator that charges",
  Effect.gen(function* () {
    // 2,500 for the scalar and 7 for the constant, where L1Block packs them
    const packed = `0x${((2_500n << 64n) | 7n).toString(16).padStart(64, "0")}` as const;
    yield* Anvil.setStorageAt(L1_BLOCK, OPERATOR_SLOT, packed);
    const token = yield* deploy(TokenCode);
    yield* sendNow(alice.address, Token(token).mint(alice.address, 1_000n));

    const client = yield* viem;
    const data = encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [bob.address, 5n],
    });
    const cases = [
      { call: { to: bob.address, data: "0x", value: 5n } as Call.Encoded, value: 5n },
      { call: Erc20(token).transfer(bob.address, 5n), to: token, data },
    ];
    for (const { call, to = bob.address, ...rest } of cases) {
      const estimate = (fields?: Tx.Fields) =>
        Fee.estimate(call as Call.Call<unknown, unknown>, {
          from: alice.address,
          ...(fields && { fields }),
        });
      const request = { account: alice.address, to, ...rest } as const;
      const [l1, operator, gas, { baseFeePerGas }] = yield* Effect.promise(() =>
        Promise.all([
          client.estimateL1Fee(request),
          client.estimateOperatorFee(request),
          client.estimateGas(request),
          client.getBlock(),
        ]),
      );
      const fee = yield* estimate({ maxPriorityFeePerGas: 1_000_000n });
      assert.strictEqual(fee.gas, gas);
      // since Jovian: the gas, times the scalar, times a hundred, and the constant
      assert.strictEqual(fee.operator, operator);
      assert.strictEqual(fee.operator, gas * 250_000n + 7n);
      assert.strictEqual(fee.execution, gas * (baseFeePerGas! + 1_000_000n));
      assert.strictEqual(fee.total, fee.execution + fee.l1 + fee.operator);
      // viem asks the oracle about a transaction with these fields, whatever will be sent
      const same = yield* estimate({
        gas: "data" in rest ? 300_000n : 21_000n,
        maxFeePerGas: 5_000_000_000n,
        maxPriorityFeePerGas: 1_000_000_000n,
        nonce: 1,
      });
      assert.isAbove(Number(l1), 0);
      assert.strictEqual(same.l1, l1);
    }
  }).pipe(Transport.on(base)),
);

local(
  "what the fields set is not asked for, and both fees are one eth_call",
  Effect.gen(function* () {
    const counting = Counting.make();
    const pay = { to: bob.address, data: "0x", value: 1n } as Call.Encoded;
    yield* Fee.estimate(pay, { from: alice.address }).pipe(counting.provide);
    assert.strictEqual(counting.count("eth_estimateGas"), 1);
    assert.strictEqual(counting.count("eth_getTransactionCount"), 1);
    assert.strictEqual(counting.count("eth_call"), 1);

    const said = Counting.make();
    const fields = { gas: 21_000n, nonce: 0, gasPrice: 3n };
    const fee = yield* Fee.estimate(pay, { from: alice.address, fields }).pipe(said.provide);
    assert.strictEqual(said.count("eth_estimateGas"), 0);
    assert.strictEqual(said.count("eth_getTransactionCount"), 0);
    assert.strictEqual(fee.gas, 21_000n);
    assert.strictEqual(fee.execution, 63_000n);
  }).pipe(Transport.on(base)),
);

local(
  "an oracle older than the fee of the operator asks for none",
  Effect.gen(function* () {
    const oracle = "0x420000000000000000000000000000000000000f" as Address.Address;
    // `getL1Fee(bytes)`, and no `getOperatorFee(uint256)`
    yield* Anvil.setCode(oracle, answering({ "0x49948e0e": 1_234n }));
    const pay = { to: bob.address, data: "0x", value: 1n } as Call.Encoded;
    const fee = yield* Fee.estimate(pay, { from: alice.address });
    assert.include(fee, { l1: 1_234n, operator: 0n, total: fee.execution + 1_234n });
  }).pipe(Transport.on(base)),
);

local(
  "a call that would revert fails with its own error, as it does when it is read",
  Effect.gen(function* () {
    const token = yield* deploy(TokenCode);
    const error = yield* Fee.estimate(Token(token).transfer(bob.address, 5n), {
      from: alice.address,
    }).pipe(Effect.flip);
    assert.strictEqual(error._tag, "ERC20InsufficientBalance");
  }).pipe(Transport.on(base)),
);

local(
  "the reads of the oracle merge with the others of a program",
  Effect.gen(function* () {
    const counting = Counting.make();
    const read = yield* Effect.all(
      {
        l1: GasPriceOracle.getL1Fee("0x1234"),
        atMost: GasPriceOracle.getL1FeeUpperBound(120n),
        operator: GasPriceOracle.getOperatorFee(65_000n),
        baseFee: GasPriceOracle.l1BaseFee(),
        blobBaseFee: GasPriceOracle.blobBaseFee(),
        scalar: GasPriceOracle.baseFeeScalar(),
        blobScalar: GasPriceOracle.blobBaseFeeScalar(),
      },
      { concurrency: "unbounded" },
    ).pipe(counting.provide);
    assert.strictEqual(counting.count("eth_call"), 1);
    const client = yield* viem;
    assert.strictEqual(read.baseFee, yield* Effect.promise(() => client.getL1BaseFee()));
    assert.isAbove(Number(read.atMost), 0);
    assert.isAbove(read.scalar + read.blobScalar, 0);
  }).pipe(Transport.on(base)),
);
