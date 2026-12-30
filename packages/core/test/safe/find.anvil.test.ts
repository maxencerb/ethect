/** From the hash the owners sign to the transaction, on the node alone or with a queue. */
import { expect } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { encodeFunctionData, parseAbi } from "viem";
import { type Address, type Hash, type Hex, RpcError, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { placeMulticall3 } from "../../src/testing/multicall3.ts";
import * as SmartAccountCode from "../fixtures/contracts/SmartAccount.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import * as Safes from "../harness/safes.ts";
import { quickly } from "../tx/kit.ts";
import { alice, as, bob, bytesOf, carol, contractOf, dan, nobody, safeOf } from "./owners.ts";

const ABC = [alice, bob, carol].map(({ address }) => address);
const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11" as Address.Address;
const pay = (value: bigint) => ({ to: nobody, value });

/** A queue that fails with this, or that has nothing. */
const failing = (_tag: "NotFound" | "Unavailable" = "NotFound") => {
  const failed = Effect.fail(new SafeQueue.Error({ reason: { _tag }, message: `It is ${_tag}` }));
  return Layer.succeed(SafeQueue.SafeQueue, {
    put: () => failed,
    get: () => failed,
    waiting: () => failed,
  });
};
const empty = Effect.provide(failing());

/** A node that gives an empty list for older logs, and does not say that it lost them. */
const withoutLogsBefore = (first: bigint) =>
  Effect.updateService(Transport.Transport, (inner) =>
    Transport.Transport.of({
      request: (method, params) =>
        Effect.map(inner.request(method, params), (answer) =>
          method === "eth_getLogs"
            ? (answer as ReadonlyArray<{ readonly blockNumber: string }>).filter(
                ({ blockNumber }) => BigInt(blockNumber) >= first,
              )
            : answer,
        ),
    }),
  );

/** A node that keeps the state of its last block alone. */
const withoutStates = Effect.updateService(Transport.Transport, (inner) =>
  Transport.Transport.of({
    request: (method, params) =>
      method === "eth_call" && String((params as ReadonlyArray<unknown>)[1]).startsWith("0x")
        ? Effect.fail(RpcError.fromWire({ code: -32000, message: "missing trie node" }))
        : inner.request(method, params),
  }),
);

const ran = (transaction: Safe.Transaction, options?: Parameters<typeof Safe.execute>[1]) =>
  Effect.flatMap(Safe.execute(transaction, options), (sent) => Tx.wait(sent));

const aggregated = (
  calls: ReadonlyArray<{ target: Address.Address; allowFailure: boolean; callData: Hex.Hex }>,
) =>
  encodeFunctionData({
    abi: parseAbi([
      "struct Call { address target; bool allowFailure; bytes callData; }",
      "function aggregate3(Call[] calls) payable",
    ]),
    args: [calls],
  });

/** Runs these in one transaction of an account that owns none of the Safes. */
const together = Effect.fnUntraced(function* (all: ReadonlyArray<Safe.Transaction>) {
  yield* placeMulticall3();
  const calls = yield* Effect.forEach(all, (one) =>
    Effect.map(bytesOf(one), (callData) => ({ target: one.safe, allowFailure: false, callData })),
  );
  const { status, transactionHash } = yield* Eth.sendTransactionSync({
    from: Safes.stranger.address,
    to: MULTICALL3,
    data: aggregated(calls),
  });
  expect(status).toBe("success");
  return transactionHash;
});

anvil("The transaction of a hash", (it) => {
  it.effect.each(Safes.versions)("is found once it was executed, with no queue: %s", (version) =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ version, owners: ABC, threshold: 2 });
      const all: Array<Safe.Transaction> = [];
      for (const value of [1n, 2n, 3n]) {
        const prepared = yield* Safe.prepare(safe, [pay(value), pay(value)]);
        const once = yield* Safe.sign(prepared).pipe(as(alice));
        const signed = yield* Safe.sign(once).pipe(as(carol));
        yield* ran(signed);
        all.push(signed);
      }
      for (const { safeTxHash, fields, calls, confirmations } of all) {
        const found = yield* Safe.get(safe, safeTxHash);
        expect(found).toMatchObject({ safe, chainId: 31337, safeTxHash, fields, calls });
        expect(found.confirmations).toHaveLength(2);
        expect(found.confirmations).toEqual(expect.arrayContaining([...confirmations]));
        expect(found.since.nonce).toBe(fields.nonce);
        expect(yield* Safe.status(found)).toMatchObject({
          _tag: "Executed",
          confirmedBy: found.confirmations.map(({ owner }) => owner),
        });
      }
    }).pipe(quickly, as(Safes.stranger), empty),
  );

  it.effect.each(Safes.versions)("is found among several of one transaction: %s", (version) =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ version, owners: ABC });
      const { safe: other } = yield* Safes.make({ version, owners: ABC, salt: 1n });
      const made = Effect.fnUntraced(function* (of: Address.Address, nonce: number, fails = false) {
        const calls = fails ? [{ to: of, data: "0xffffffff" as const }] : [pay(BigInt(nonce))];
        const prepared = yield* Safe.prepare(of, calls, { nonce });
        const fields = { ...prepared.fields, safeTxGas: fails ? 50_000n : 0n };
        const safeTxHash = yield* Safe.hash({ ...prepared, fields });
        return yield* Safe.sign({ ...prepared, fields, safeTxHash });
      });
      const all = [
        yield* made(safe, 0),
        yield* made(other, 0),
        yield* made(safe, 1, true),
        yield* made(safe, 2),
      ];
      const hash = yield* together(all);
      const receipt = yield* Eth.getTransactionReceipt(hash);
      yield* ran(yield* made(safe, 3));
      for (const [index, { fields, safeTxHash, safe }] of all.entries()) {
        const found = yield* Safe.get(safe, safeTxHash);
        expect(found.fields).toEqual(fields);
        // the Safe as it was before the block
        expect(found.since).toEqual({ block: receipt!.blockNumber - 1n, nonce: 0 });
        const _tag = index === 2 ? "Failed" : "Executed";
        expect(yield* Safe.status(found)).toMatchObject({ _tag, hash });
      }
    }).pipe(quickly, as(alice), empty),
  );

  it.effect("is found when a Safe that owns this one executed it", () =>
    Effect.gen(function* () {
      const { safe: parent } = yield* Safes.make({ owners: [alice.address], salt: 1n });
      const { safe } = yield* Safes.make({ owners: [parent] });
      const pending = yield* Tx.submit([pay(3n)]).pipe(
        Effect.provide(Safe.signer(safe).pipe(Layer.provide(safeOf(parent, alice)))),
        Effect.provide(SafeQueue.memory),
      );
      yield* Chain.allMined;
      const [safeTxHash] = (pending as Tx.Handle).id.split(".") as [Hash.Hash];
      const found = yield* Safe.get(safe, safeTxHash);
      expect(found.calls).toMatchObject([pay(3n)]);
      // sending it was the approval: it has no signature
      expect(found.confirmations).toEqual([]);
      expect((yield* Safe.status(found))._tag).toBe("Executed");
    }).pipe(quickly, empty),
  );

  it.effect("is found when the Safe ran it inside another one of its own", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      yield* placeMulticall3();
      const inner = yield* Safe.sign(yield* Safe.prepare(safe, [pay(7n)], { nonce: 1 }));
      const data = aggregated([
        { target: safe, allowFailure: false, callData: yield* bytesOf(inner) },
      ]);
      const outer = yield* Safe.sign(yield* Safe.prepare(safe, [{ to: MULTICALL3, data }]));
      yield* ran(outer);
      for (const { fields, safeTxHash } of [outer, inner]) {
        const found = yield* Safe.get(safe, safeTxHash);
        expect(found.fields).toEqual(fields);
        expect(yield* Safe.status(found)).toMatchObject({ _tag: "Executed" });
      }
    }).pipe(quickly, as(alice), empty),
  );

  it.effect("has the signature of a contract, and none of who approved by sending", () =>
    Effect.gen(function* () {
      const account = yield* deploy(SmartAccountCode, carol.address);
      const owners = [account, alice.address, dan.address];
      const { safe } = yield* Safes.make({ version: "1.5.0", owners, threshold: 3 });
      const signed = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)])).pipe(
        Effect.provide(contractOf(account, carol)),
        Effect.flatMap((one) => Safe.sign(one).pipe(as(alice))),
      );
      yield* ran(signed, { approve: true }).pipe(as(dan));
      const { confirmations } = yield* Safe.get(safe, signed.safeTxHash);
      expect(confirmations).toHaveLength(2);
      expect(confirmations).toEqual(expect.arrayContaining([...signed.confirmations]));
    }).pipe(quickly, empty),
  );

  it.effect("is that of the queue while it waits, and once another took its place", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const waits = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)], { note: "Rent" }));
      yield* Safe.propose(waits);
      const node = Counting.make();
      const found = yield* Safe.get(safe, waits.safeTxHash).pipe(node.provide);
      expect(found).toMatchObject({ fields: waits.fields, note: "Rent" });
      expect(node.count("eth_getLogs")).toBe(0);
      yield* Anvil.mine(100);
      yield* ran(yield* Safe.sign(yield* Safe.prepare(safe, [pay(2n)])));
      expect((yield* Safe.status(yield* Safe.get(safe, waits.safeTxHash)))._tag).toBe("NonceUsed");
      yield* Anvil.mine(200);
      const dead = yield* Safe.get(safe, waits.safeTxHash);
      expect(dead.since.block).toBeGreaterThan(0n);
      expect((yield* Safe.status(dead))._tag).toBe("Replaced");
    }).pipe(quickly, as(alice), Effect.provide(SafeQueue.memory)),
  );

  it.effect("is over for a node that has no state of before, once another took its place", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      yield* Anvil.mine(100);
      const waits = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)]));
      yield* Safe.propose(waits);
      yield* ran(yield* Safe.sign(yield* Safe.prepare(safe, [pay(2n)])));
      yield* Anvil.mine(200);
      const dead = yield* Safe.get(safe, waits.safeTxHash).pipe(withoutStates);
      // each of its executions is looked at: none is this one
      expect(dead.since).toEqual({ block: 0n, nonce: 0 });
      expect((yield* Safe.status(dead))._tag).toBe("Replaced");
    }).pipe(quickly, as(alice), Effect.provide(SafeQueue.memory)),
  );

  it.effect("is found after bytes that begin as an execution and are none", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const signed = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)]));
      const other = yield* Safe.sign(yield* Safe.prepare(safe, [pay(2n)]));
      const execution = (yield* bytesOf(signed)).slice(2);
      // a contract that hands on to the Safe what follows the first 512 bytes
      const relay = `0x${"ac".repeat(20)}` as Address.Address;
      const skip = "610200";
      const code = `${skip}360380${skip}5f375f5f915f5f73${safe.slice(2)}5af100`;
      yield* Anvil.setCode(relay, `0x${code}`);
      // the selector alone, between two bytes, and the whole of another transaction that did not run
      const junk = `6a761202${"0".repeat(7)}6a7612020${(yield* bytesOf(other)).slice(2)}`;
      const data = `0x${junk.slice(0, 1024).padEnd(1024, "0")}${execution}` as Hex.Hex;
      yield* Eth.sendTransactionSync({
        from: Safes.stranger.address,
        to: relay,
        data,
        gas: 500_000n,
      });
      expect((yield* Safe.info(safe)).nonce).toBe(1);
      const found = yield* Safe.get(safe, signed.safeTxHash);
      expect(found.fields).toEqual(signed.fields);
      expect(found.confirmations).toEqual(signed.confirmations);
    }).pipe(quickly, as(alice), empty),
  );

  it.effect("is looked for from the last block back, and no further than it takes", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const old = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)]));
      yield* ran(old);
      yield* Anvil.mine(5_000);
      const late = yield* Safe.sign(yield* Safe.prepare(safe, [pay(2n)]));
      yield* ran(late);
      const asked = Effect.fnUntraced(function* (safeTxHash: Hash.Hash) {
        const node = Counting.make();
        const found = yield* Safe.get(safe, safeTxHash).pipe(node.provide);
        expect(found.safeTxHash).toBe(safeTxHash);
        return node.count("eth_getLogs");
      });
      expect(yield* asked(late.safeTxHash)).toBe(1);
      expect(yield* asked(old.safeTxHash)).toBe(2);
      expect((yield* Safe.status(yield* Safe.get(safe, old.safeTxHash)))._tag).toBe("Executed");
    }).pipe(quickly, as(alice), empty),
  );

  it.effect("is found on each side of where one range of blocks ends", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      yield* ran(yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)])));
      const second = yield* Safe.sign(yield* Safe.prepare(safe, [pay(2n)]));
      yield* ran(second);
      // the first range ends 2,000 blocks back
      yield* Anvil.mine(1_999);
      for (const back of [1_999, 2_000, 2_001, 2_002]) {
        const found = yield* Effect.result(Safe.get(safe, second.safeTxHash));
        expect(found, `${back} blocks back`).toMatchObject({ _tag: "Success" });
        yield* Anvil.mine(1);
      }
    }).pipe(quickly, as(alice), empty),
  );

  it.effect("counts its nonces from the Safe that was read, and not from what it ran since", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const signed = (nonce: number) =>
        Effect.flatMap(Safe.prepare(safe, [pay(BigInt(nonce))], { nonce }), (one) =>
          Safe.sign(one),
        );
      const [first, second, third] = [yield* signed(0), yield* signed(1), yield* signed(2)];
      yield* ran(first);
      yield* ran(second);
      const transport = yield* Transport.Transport;
      const input = yield* bytesOf(third);
      let isRun = false;
      // the Safe runs one more between the read of its nonce and that of its logs
      const meanwhile = Effect.updateService(Transport.Transport, () =>
        Transport.Transport.of({
          request: (method, params) =>
            Effect.suspend(() => {
              if (method !== "eth_getLogs" || isRun) return transport.request(method, params);
              isRun = true;
              return Eth.sendTransactionSync({
                from: Safes.stranger.address,
                to: safe,
                data: input,
              }).pipe(
                Effect.provideService(Transport.Transport, transport),
                Effect.orDie,
                Effect.andThen(transport.request(method, params)),
              );
            }),
        }),
      );
      const found = yield* Safe.get(safe, second.safeTxHash).pipe(meanwhile);
      expect(isRun).toBe(true);
      expect(found.fields).toEqual(second.fields);
      expect(found.since.nonce).toBe(1);
      expect(yield* Safe.status(found)).toMatchObject({ _tag: "Executed" });
    }).pipe(quickly, as(alice), empty),
  );

  it.effect("has each owner once, whatever follows the signatures the Safe read", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const signed = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)]));
      const [own] = signed.confirmations;
      const { to, value, data, safeTxGas, baseGas, gasPrice, gasToken, refundReceiver } =
        signed.fields;
      // the Safe reads as many as it needs, and looks at nothing after them
      const twice = `${own!.signature}${own!.signature.slice(2)}abcdef` as Hex.Hex;
      yield* Tx.send(
        Safe.Contract(safe).execTransaction(
          to,
          value,
          data,
          0,
          safeTxGas,
          baseGas,
          gasPrice,
          gasToken,
          refundReceiver,
          twice,
        ),
      );
      const found = yield* Safe.get(safe, signed.safeTxHash);
      expect(found.confirmations).toEqual([own]);
    }).pipe(quickly, as(alice), empty),
  );

  it.effect("is said to be nowhere, and never made up", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const { safe: other } = yield* Safes.make({ owners: ABC, salt: 1n });
      const signed = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)]));
      const unknown = yield* Effect.flip(Safe.get(safe, signed.safeTxHash).pipe(empty));
      expect(unknown).toMatchObject({ _tag: "SafeQueueError", reason: { _tag: "NotFound" } });
      expect(unknown.message).toContain("did not execute it");
      const down = Effect.provide(failing("Unavailable"));
      const away = yield* Effect.flip(Safe.get(safe, signed.safeTxHash).pipe(down));
      expect(away).toMatchObject({ reason: { _tag: "Unavailable" } });
      // a queue that gives another one under this hash
      const lying = Layer.succeed(SafeQueue.SafeQueue, {
        put: () => Effect.succeed("Added" as const),
        get: () => Effect.succeed({ ...signed, fields: { ...signed.fields, value: 9n } }),
        waiting: () => Effect.succeed([]),
      });
      const lied = Safe.get(safe, signed.safeTxHash).pipe(Effect.provide(lying));
      expect(yield* Effect.flip(lied)).toMatchObject({ reason: { _tag: "Mismatch" } });
      yield* ran(signed);
      // the node knows better than a queue that lies, or that is down
      for (const found of [yield* lied, yield* Safe.get(safe, signed.safeTxHash).pipe(down)]) {
        expect(found.fields).toEqual(signed.fields);
      }
      // it is the transaction of one Safe
      const elsewhere = yield* Effect.flip(Safe.get(other, signed.safeTxHash).pipe(empty));
      expect(elsewhere).toMatchObject({ reason: { _tag: "NotFound" } });
    }).pipe(quickly, as(alice)),
  );

  it.effect("is never said to be nowhere by a node that does not have all the logs", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const all: Array<Safe.Transaction> = [];
      for (const value of [1n, 2n, 3n]) {
        const signed = yield* Safe.sign(yield* Safe.prepare(safe, [pay(value)]));
        yield* ran(signed);
        yield* Anvil.mine(100);
        all.push(signed);
      }
      const [first, , last] = all as [Safe.Transaction, Safe.Transaction, Safe.Transaction];
      // the logs of the last execution only
      const pruned = withoutLogsBefore(
        yield* Eth.blockNumber().pipe(Effect.map((at) => at - 110n)),
      );
      const refused = yield* Effect.flip(Safe.get(safe, first.safeTxHash).pipe(pruned));
      expect(refused).toMatchObject({
        _tag: "SafeQueueError",
        reason: { _tag: "LogsMissing", executions: 2 },
      });
      expect(refused.message).toContain("does not have the logs of 2 of its 3 executions");
      expect(refused.message).toContain("Do not propose the payment again");
      expect((yield* Safe.get(safe, last.safeTxHash).pipe(pruned)).fields).toEqual(last.fields);
      const nowhere = Safe.get(safe, `0x${"ab".repeat(32)}` as Hash.Hash);
      expect(yield* Effect.flip(nowhere)).toMatchObject({ reason: { _tag: "NotFound" } });
    }).pipe(quickly, as(alice), empty),
  );

  it.effect("has the signatures of its owners alone, whatever was put in the queue", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const made = yield* Safe.sign(yield* Safe.prepare(safe, [pay(7n)])).pipe(as(alice));
      const [own] = made.confirmations;
      const queue = yield* SafeQueue.SafeQueue;
      yield* queue.put(made);
      // the signature of alice under the name of bob, and one of who owns nothing
      yield* queue.put({ ...made, confirmations: [{ ...own!, owner: bob.address }] });
      yield* queue.put({ ...made, confirmations: [{ ...own!, owner: dan.address }] });
      const waits = yield* Safe.get(safe, made.safeTxHash);
      expect(waits.confirmations).toEqual([own]);
      const signed = yield* Safe.sign(waits).pipe(as(carol));
      yield* Safe.propose(signed);
      yield* ran(signed);
      const executed = yield* Safe.get(safe, made.safeTxHash);
      expect(executed.confirmations).toEqual(signed.confirmations);
    }).pipe(quickly, as(Safes.stranger), Effect.provide(SafeQueue.memory)),
  );

  it.effect("is not known when a contract made its fields", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const signed = yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)]));
      // this contract calls the Safe with bytes it holds itself: the transaction has none of them
      const bytes = (yield* bytesOf(signed)).slice(2);
      const word = (value: number) => value.toString(16).padStart(4, "0");
      const size = word(bytes.length / 2);
      // CODECOPY of the bytes that follow the 44 of this code, then CALL
      const copy = `61${size}61${word(44)}600039`;
      const call = `6000600061${size}6000600073${safe.slice(2)}5af100`;
      expect((copy + call).length / 2).toBe(44);
      const holder = `0x${"ab".repeat(20)}` as Address.Address;
      yield* Anvil.setCode(holder, `0x${copy}${call}${bytes}`);
      yield* Eth.sendTransactionSync({ from: Safes.stranger.address, to: holder, gas: 500_000n });
      expect((yield* Safe.info(safe)).nonce).toBe(1);
      const refused = yield* Effect.flip(Safe.get(safe, signed.safeTxHash));
      expect(refused).toMatchObject({ _tag: "SafeError", reason: { _tag: "Unreadable" } });
      expect(refused.message).toContain("in the transaction 0x");
    }).pipe(as(alice), empty),
  );
});
