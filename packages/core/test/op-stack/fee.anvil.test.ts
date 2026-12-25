import { assert } from "@effect/vitest";
import { Effect } from "effect";
import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  type Hex,
  parseAbi,
  parseTransaction,
} from "viem";
import { base as viemBase } from "viem/chains";
import { publicActionsL2 } from "viem/op-stack";
import { base } from "../../src/chains.ts";
import { type Address, Call, Delegation, Erc20, Transport, Tx } from "../../src/index.ts";
import { Fee, GasPriceOracle } from "../../src/op-stack.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { Token } from "../contract/definitions.ts";
import { deploy } from "../harness/deploy.ts";
import * as Counting from "../harness/counting.ts";
import { sendNow } from "../tx/kit.ts";
import { alice, answering, bob, local } from "./kit.ts";
import { through } from "./requests.ts";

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

const oracleAbi = parseAbi(["function getL1Fee(bytes) view returns (uint256)"]);
const aggregateAbi = parseAbi([
  "struct Call { address target; bool allowFailure; bytes callData; }",
  "function aggregate3(Call[]) payable",
]);

/** The transactions that a request, of several reads, gives to the oracle. */
const givenIn = (request: Hex) =>
  decodeFunctionData({ abi: aggregateAbi, data: request })
    .args[0].filter(({ callData }) => callData.startsWith("0x49948e0e"))
    .map(({ callData }) => decodeFunctionData({ abi: oracleAbi, data: callData }).args[0])
    .map((serialized) => parseTransaction(serialized));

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
      // since Jovian: the gas, times the scalar, times a hundred, and the constant
      assert.strictEqual(fee.operator, operator);
      assert.strictEqual(fee.operator, gas * 250_000n + 7n);
      assert.strictEqual(fee.execution, gas * (baseFeePerGas! + 1_000_000n));
      assert.strictEqual(fee.fee, fee.execution + fee.l1 + fee.operator);
      // at most: what the fields allow, the operator for all of the gas, and an L1 twice as dear
      const [{ gas: limit, maxFeePerGas: cap }] = fee.fields as [Required<Tx.Fields>];
      assert.isAbove(Number(limit), "data" in rest ? Number(gas) : 0);
      assert.strictEqual(fee.maxFee, limit! * cap! + (limit! * 250_000n + 7n) + 2n * fee.l1);
      // the part of the gas is the one of `Tx.estimate`
      const { fee: execution, fields } = yield* Tx.estimate(call as Call.Call<unknown, unknown>, {
        from: alice.address,
        fields: { maxPriorityFeePerGas: 1_000_000n },
      });
      assert.strictEqual(fee.execution, execution);
      assert.deepStrictEqual(fee.fields, fields);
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
    assert.deepStrictEqual(fee.fields, [fields]);
    assert.strictEqual(fee.execution, 63_000n);
  }).pipe(Transport.on(base)),
);

local(
  "the nonce is asked beside the gas, and the oracle as soon as the price is known",
  Effect.gen(function* () {
    // the trip of a request comes after those of all that was answered when it was asked
    let answered = 0;
    const trips: Record<string, number> = {};
    const estimate = (calls: ReadonlyArray<Call.Encoded>) =>
      Fee.estimate(calls, { from: alice.address }).pipe(
        Transport.on(base),
        through(({ method, ask }) =>
          Effect.suspend(() => {
            const trip = (trips[method] = answered + 1);
            // long enough for the others of its trip to leave
            return Effect.tap(Effect.delay(ask, "50 millis"), () =>
              Effect.sync(() => (answered = Math.max(answered, trip))),
            );
          }),
        ),
      );
    const pay = { to: bob.address, data: "0x", value: 1n } as Call.Encoded;
    yield* estimate([pay]);
    assert.deepStrictEqual(trips, {
      eth_getBlockByNumber: 1,
      eth_estimateGas: 1,
      eth_getTransactionCount: 1,
      eth_maxPriorityFeePerGas: 2,
      eth_call: 3,
    });
  }),
);

local(
  "an oracle older than the fee of the operator asks for none",
  Effect.gen(function* () {
    const oracle = "0x420000000000000000000000000000000000000f" as Address.Address;
    // `getL1Fee(bytes)`, and no `getOperatorFee(uint256)`
    yield* Anvil.setCode(oracle, answering({ "0x49948e0e": 1_234n }));
    const pay = { to: bob.address, data: "0x", value: 1n } as Call.Encoded;
    const fee = yield* Fee.estimate(pay, { from: alice.address });
    assert.include(fee, { l1: 1_234n, operator: 0n, fee: fee.execution + 1_234n });
  }).pipe(Transport.on(base)),
);

local(
  "a call that would revert fails as it does when it is sent, with its own error",
  Effect.gen(function* () {
    const token = yield* deploy(TokenCode);
    const error = yield* Fee.estimate(Token(token).transfer(bob.address, 5n), {
      from: alice.address,
    }).pipe(Effect.flip);
    assert(error._tag === "TxReverted");
    assert.strictEqual(error.reason._tag, "ERC20InsufficientBalance");
  }).pipe(Transport.on(base)),
);

local(
  "an account that cannot pay is told the cost all the same",
  Effect.gen(function* () {
    const poor = `0x${"9d".repeat(20)}` as Address.Address;
    const pay = { to: bob.address, data: "0x", value: 10n ** 18n } as Call.Encoded;
    const [without, rich] = yield* Effect.all([
      Fee.estimate(pay, { from: poor }),
      Fee.estimate(pay, { from: alice.address, fields: { nonce: 0 } }),
    ]);
    assert.isAbove(Number(without.fee), 0);
    assert.strictEqual(without.execution, rich.execution);
    // the nonce of a transaction is no part of what it costs to publish, but for its bytes
    assert.isAtMost(Math.abs(Number(without.l1 - rich.l1)), Number(rich.l1) / 5);
  }).pipe(Transport.on(base)),
);

local(
  "several calls: the oracle is given each at its own nonce, in one request, and the fees add up",
  Effect.gen(function* () {
    const packed = `0x${((2_500n << 64n) | 7n).toString(16).padStart(64, "0")}` as const;
    yield* Anvil.setStorageAt(L1_BLOCK, OPERATOR_SLOT, packed);
    const token = yield* deploy(TokenCode);
    yield* sendNow(alice.address, Token(token).mint(alice.address, 1_000n));
    const nonce = yield* Eth.getTransactionCount(alice.address, "latest");
    const calls = [
      Erc20(token).approve(bob.address, 5n),
      Erc20(token).transfer(bob.address, 7n),
    ] as const;
    const counting = Counting.make();
    const both = yield* Fee.estimate(calls, { from: alice.address }).pipe(counting.provide);
    // a simulation of the two together, and the oracle
    assert.strictEqual(counting.count("eth_getTransactionCount"), 1);
    assert.strictEqual(counting.count("eth_call"), 1);
    const asked = counting.requests.find(({ method }) => method === "eth_call")!;
    const [{ data }] = asked.params as readonly [{ readonly data: Hex }];
    const nonces = givenIn(data).map((transaction) => transaction.nonce);
    assert.deepStrictEqual(nonces, [nonce, nonce + 1]);
    const [first, second] = yield* Effect.forEach(calls, (call, index) =>
      Fee.estimate(call, {
        from: alice.address,
        fields: { ...both.fields[index]!, nonce: nonce + index },
      }),
    );
    assert.strictEqual(both.fields.length, 2);
    assert.strictEqual(both.l1, first!.l1 + second!.l1);
    assert.strictEqual(both.fee, both.execution + both.l1 + both.operator);
    // with the limits set, what is used at most is what is used
    assert.strictEqual(both.maxFee, first!.maxFee + second!.maxFee);
    assert.isBelow(Number(both.fee), Number(first!.fee + second!.fee));
  }).pipe(Transport.on(base)),
);

local(
  "Tx.delegate holds: the account runs the code, and the authorization is published too",
  Effect.gen(function* () {
    yield* AnvilNode.placeDelegate(Delegation.simple7702);
    const { address } = Delegation.simple7702;
    const pay = { to: bob.address, value: 1n };
    const data = yield* Delegation.simple7702.encode(
      yield* Effect.forEach([pay, pay], Call.encode),
    );
    const batch = { to: alice.address, data };
    const counting = Counting.make();
    const fee = yield* Fee.estimate(batch, { from: alice.address }).pipe(
      Tx.delegate(address),
      counting.provide,
    );
    const gas = yield* Tx.estimate(batch, { from: alice.address }).pipe(Tx.delegate(address));
    assert.strictEqual(fee.execution, gas.fee);
    assert.deepStrictEqual(fee.fields, gas.fields);

    const asked = counting.requests.find(({ method }) => method === "eth_call")!;
    const [{ data: request }] = asked.params as readonly [{ readonly data: Hex }];
    const [given] = givenIn(request);
    assert.strictEqual(given!.authorizationList?.[0]?.address.toLowerCase(), address);
    // some hundred bytes more than without it
    const without = yield* Fee.estimate(batch, { from: alice.address });
    assert.isAbove(Number(fee.l1), Number(without.l1));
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
