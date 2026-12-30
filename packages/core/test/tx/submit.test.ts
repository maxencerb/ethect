import { assert, describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import {
  Abi,
  type Address,
  Blob,
  Call,
  Err,
  Fn,
  type Hex,
  Signer,
  Tx,
  type _,
} from "../../src/index.ts";
import { Reverted } from "../../src/signer/Estimate.ts";
import { ExceededMaxDeposit, Probe, Token, Vault } from "../contract/definitions.ts";
import { onChain, scripted } from "./kit.ts";

const TOKEN = `0x${"70".repeat(20)}` as Address.Address;
const VAULT = `0x${"7a".repeat(20)}` as Address.Address;
const PROBE = `0x${"9b".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;

const transfer = { to: TOKEN, data: Token.transfer(bob, 2n) };
const deposit = { to: VAULT, data: Vault.deposit(5n, bob) };

const hashes: Tx.Pending = {
  _tag: "Transactions",
  hashes: [`0x${"11".repeat(32)}`],
  from: bob,
  chainId: 1,
};

const none: Signer.Capabilities = { atomic: "unsupported", unattended: false, all: {} };

/** A signer that takes everything, and says it has the capabilities given. */
const taking = (all: Signer.Capabilities["all"] = {}, unattended = false) =>
  scripted({
    capabilities: () => Effect.succeed({ ...none, unattended, all }),
    submit: () => Effect.succeed(hashes),
  });

describe("Tx.submit: what the signer is asked", () => {
  it.effect("the calls encoded, with the step's sender, chain and atomicity", () =>
    Effect.gen(function* () {
      const signer = taking();
      const pending = yield* Tx.submit(transfer).pipe(signer.provide, onChain(8453));
      assert.strictEqual(pending, hashes);
      const { to, data, value } = yield* Call.encode(transfer);
      assert.deepStrictEqual(signer.asked.submits, [
        { calls: [{ to, data, value }], atomic: true, from: signer.account, chainId: 8453 },
      ]);
      // one call needs no capability of the signer: it was not asked what it can do
      assert.deepStrictEqual(signer.asked.capabilities, []);
    }),
  );

  it.effect("each shape of call, as a transaction carries it", () =>
    Effect.gen(function* () {
      const signer = scripted({
        capabilities: () => Effect.succeed({ ...none, unattended: true }),
        submit: () => Effect.succeed(hashes),
      });
      const bytecode: Hex.Hex = "0x6080604052";
      yield* Tx.submit([
        transfer,
        // a payable function, and what it is paid
        { to: PROBE, data: Probe.pay(), value: 5n },
        // raw bytes, with ether
        { to: PROBE, data: "0xd0e30db0", value: 3n },
        // ether alone
        { to: bob, value: 1n },
        // no address: a deployment
        { data: bytecode },
      ]).pipe(signer.provide, onChain(1));
      assert.deepStrictEqual(signer.asked.submits[0]?.calls, [
        { to: TOKEN, data: yield* Fn.encodeCall(transfer.data), value: 0n },
        { to: PROBE, data: Probe.pay.selector, value: 5n },
        { to: PROBE, data: "0xd0e30db0", value: 3n },
        { to: bob, data: "0x", value: 1n },
        { to: undefined, data: bytecode, value: 0n },
      ]);
    }),
  );

  it.effect("the id and the transaction fields, as they are given", () =>
    Effect.gen(function* () {
      const signer = taking();
      const fields = { nonce: 7, maxFeePerGas: 9n };
      yield* Tx.submit(transfer, { id: "0xb47c", fields }).pipe(signer.provide, onChain(1));
      const [request] = signer.asked.submits;
      assert.strictEqual(request?.id, "0xb47c");
      assert.strictEqual(request?.fields, fields);
      assert.isFalse("capabilities" in request!);
    }),
  );

  it.effect("a step is submitted without planning: the signer says nothing first", () =>
    Effect.gen(function* () {
      const signer = taking();
      const step: Tx.Step = {
        _tag: "Calls",
        calls: [transfer, deposit],
        atomic: false,
        from: bob,
        chainId: 10,
      };
      yield* Tx.submit(step).pipe(signer.provide, onChain(1));
      const [request] = signer.asked.submits;
      assert.deepStrictEqual(
        [request?.calls.length, request?.atomic, request?.from, request?.chainId],
        [2, false, bob, 10],
      );
      assert.deepStrictEqual(signer.asked.capabilities, []);
    }),
  );

  it.effect("the calls as batch says, when the signer could do otherwise", () =>
    Effect.gen(function* () {
      const calls = [transfer, deposit] as const;
      const each = taking({}, true);
      const refused = yield* Effect.flip(Tx.submit(calls, { batch: "atomic" })).pipe(
        each.provide,
        onChain(1),
      );
      assert.strictEqual(refused._tag === "TxUnsupported" && refused.reason._tag, "Atomic");
      assert.deepStrictEqual(each.asked.submits, []);

      const together = scripted({
        capabilities: () => Effect.succeed({ ...none, atomic: "supported" }),
        submit: () => Effect.succeed(hashes),
      });
      const alone = yield* Effect.flip(Tx.submit(calls, { batch: "never" })).pipe(
        together.provide,
        onChain(1),
      );
      assert.strictEqual(alone._tag === "TxUnsupported" && alone.reason._tag, "Atomic");
      assert.include(alone.message, '"never"');
      assert.deepStrictEqual(together.asked.submits, []);

      // the key wins over what is piped, and one call is one signature either way
      yield* Tx.submit(calls, { batch: "atomic" }).pipe(
        Tx.batch("never"),
        together.provide,
        onChain(1),
      );
      yield* Tx.submit(transfer, { batch: "never" }).pipe(together.provide, onChain(1));
      assert.deepStrictEqual(
        together.asked.submits.map(({ calls, atomic }) => [calls.length, atomic]),
        [
          [2, true],
          [1, true],
        ],
      );
    }),
  );

  it.effect("an argument that does not encode is an AbiError, and the signer is not asked", () =>
    Effect.gen(function* () {
      const signer = taking();
      const set = Fn.nonpayable<[value: _]>()("set", { inputs: [Abi.uint8] });
      const error = yield* Tx.submit({ to: TOKEN, data: set(256n as never) }).pipe(
        Effect.flip,
        signer.provide,
        onChain(1),
      );
      assert.strictEqual(error._tag, "AbiError");
      assert.deepStrictEqual(signer.asked.submits, []);
    }),
  );
});

describe("Tx.submit and Tx.send: the fields of several calls", () => {
  const calls = [transfer, deposit, transfer] as const;
  const sidecar = new Blob.Sidecar({ blobs: [], commitments: [], proofs: [] });
  /** What a signer that takes several calls answers both verbs, which ask it for nothing. */
  const refused = Effect.fnUntraced(function* (
    list: ReadonlyArray<(typeof calls)[number]>,
    fields: Tx.Fields | ReadonlyArray<Tx.Fields>,
  ) {
    const signer = taking({}, true);
    const step = { _tag: "Calls", calls: list, atomic: false, from: bob, chainId: 1 } as const;
    const errors = yield* Effect.all([
      Effect.flip(Effect.asVoid(Tx.submit(list, { fields }))),
      Effect.flip(Effect.asVoid(Tx.submit(step, { fields }))),
      Effect.flip(Effect.asVoid(Tx.send(list, { fields }))),
    ]).pipe(signer.provide, onChain(1));
    for (const error of errors) {
      assert.strictEqual(
        error._tag === "TxUnsupported" && error.reason._tag,
        "Signing",
        error.message,
      );
    }
    assert.deepStrictEqual(signer.asked.submits, []);
    const [message, ...others] = new Set(errors.map((error) => error.message));
    assert.deepStrictEqual(others, []);
    return message!;
  });

  it.effect("a list is as long as the calls", () =>
    Effect.gen(function* () {
      const long = (given: number, sent: number) =>
        `fields is a list of ${given}, and the calls are ${sent}: give one set for each call, {} for a call with none`;
      assert.strictEqual(yield* refused(calls, [{}, { gas: 1n }]), long(2, 3));
      assert.strictEqual(yield* refused(calls, [{}, {}, {}, {}]), long(4, 3));
      assert.strictEqual(yield* refused(calls, []), long(0, 3));
      assert.strictEqual(yield* refused([], [{}]), long(1, 0));
      // one call that is no list is one call too
      const signer = taking({}, true);
      const error = yield* Effect.flip(Tx.send(transfer, { fields: [{}, {}] })).pipe(
        signer.provide,
        onChain(1),
      );
      assert.strictEqual(error.message, long(2, 1));
    }),
  );

  it.effect("what is of one transaction is given at the place of its call", () =>
    Effect.gen(function* () {
      const cases = {
        nonce: { nonce: 7, gas: 1n },
        sidecar: { sidecar },
        blobVersionedHashes: { blobVersionedHashes: [`0x01${"00".repeat(31)}`] },
        authorizationList: { authorizationList: [] },
      } satisfies Record<string, Tx.Fields>;
      for (const [name, fields] of Object.entries(cases)) {
        assert.strictEqual(
          yield* refused(calls, fields),
          `${name} is of one transaction, and these calls take 3: give fields as a list, with it at the place of its call`,
        );
      }
      // calls that go as one take one transaction, and what is not of one goes with each
      const signer = taking({}, true);
      const step = { _tag: "Calls", calls, atomic: true, from: bob, chainId: 1 } as const;
      yield* Tx.submit(step, { fields: cases.nonce }).pipe(signer.provide, onChain(1));
      yield* Tx.submit(calls, { fields: { gas: 1n } }).pipe(signer.provide, onChain(1));
      yield* Tx.submit([transfer], { fields: cases.nonce }).pipe(signer.provide, onChain(1));
      assert.deepStrictEqual(
        signer.asked.submits.map(({ fields }) => fields),
        [cases.nonce, { gas: 1n }, cases.nonce],
      );
    }),
  );

  it.effect("no call is nothing to send, unless there are blobs", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* refused([], { sidecar }),
        "There are blobs and no call: a transaction carries them, such as { to: inbox }",
      );
      const signer = taking({}, true);
      const none = Effect.forEach([{ gas: 1n }, { nonce: 7 }, []], (fields) =>
        Tx.send([], { fields }),
      ).pipe(signer.provide, onChain(1));
      assert.deepStrictEqual(yield* none, [[], [], []]);
      assert.deepStrictEqual(signer.asked.submits, []);
    }),
  );
});

describe("Tx.submit: optional capabilities", () => {
  const url = "https://paymaster.example";

  it.effect("one the signer does not have is left out, and the others are asked for", () =>
    Effect.gen(function* () {
      const signer = taking({ paymasterService: { supported: true } });
      yield* Tx.submit(transfer, {
        capabilities: {
          paymasterService: { url, optional: true },
          flowControl: { optional: true },
          auxiliaryFunds: {},
        },
      }).pipe(signer.provide, onChain(1));
      assert.deepStrictEqual(signer.asked.submits[0]?.capabilities, {
        paymasterService: { url, optional: true },
        auxiliaryFunds: {},
      });
      assert.deepStrictEqual(signer.asked.capabilities, [[signer.account, 1]]);
    }),
  );

  it.effect("with none left, the call is a plain transaction: no capability is asked for", () =>
    Effect.gen(function* () {
      const signer = taking();
      yield* Tx.submit(transfer, {
        capabilities: { paymasterService: { url, optional: true } },
      }).pipe(signer.provide, onChain(1));
      assert.isFalse("capabilities" in signer.asked.submits[0]!);
    }),
  );

  it.effect("one that is `undefined` is not asked for", () =>
    Effect.gen(function* () {
      const signer = taking();
      yield* Tx.submit(transfer, { capabilities: { auxiliaryFunds: undefined } }).pipe(
        signer.provide,
        onChain(1),
      );
      assert.isFalse("capabilities" in signer.asked.submits[0]!);
      assert.isEmpty(signer.asked.capabilities);
    }),
  );

  it.effect("one the signer reports as unsupported is one it does not have", () =>
    Effect.gen(function* () {
      const signer = taking({
        paymasterService: { supported: false },
        atomic: { status: "unsupported" },
        flowControl: { supported: true },
      });
      yield* Tx.submit(transfer, {
        capabilities: {
          paymasterService: { url, optional: true },
          atomic: { optional: true },
          flowControl: { optional: true },
        },
      }).pipe(signer.provide, onChain(1));
      assert.deepStrictEqual(signer.asked.submits[0]?.capabilities, {
        flowControl: { optional: true },
      });
    }),
  );

  it.effect(
    "a capability that is not optional is asked for as it is: the signer is not asked what it has",
    () =>
      Effect.gen(function* () {
        const signer = taking();
        yield* Tx.submit(transfer, { capabilities: { paymasterService: { url } } }).pipe(
          signer.provide,
          onChain(1),
        );
        assert.deepStrictEqual(signer.asked.submits[0]?.capabilities, {
          paymasterService: { url },
        });
        assert.deepStrictEqual(signer.asked.capabilities, []);
      }),
  );

  it.effect("no capability at all asks for none", () =>
    Effect.gen(function* () {
      const signer = taking();
      yield* Tx.submit(transfer, { capabilities: {} }).pipe(signer.provide, onChain(1));
      assert.isFalse("capabilities" in signer.asked.submits[0]!);
    }),
  );
});

describe("Tx.submit: what the signer answers", () => {
  /** `ERC4626ExceededMaxDeposit(bob, 5, 3)`, as a node gives the data of a revert. */
  const overTheCap: Hex.Hex = `0x79012fb2${[bob.slice(2), "5", "3"]
    .map((word) => word.padStart(64, "0"))
    .join("")}`;

  it.effect("a revert found while estimating is a TxReverted with the errors of that call", () =>
    Effect.gen(function* () {
      const signer = scripted({
        capabilities: () => Effect.succeed({ ...none, unattended: true }),
        submit: () => Effect.fail(new Reverted({ call: 1, data: overTheCap })),
      });
      const error = yield* Tx.submit([transfer, deposit]).pipe(
        Effect.flip,
        signer.provide,
        onChain(1),
      );
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      assert.strictEqual(error.reason.max, 3n);
      assert.deepStrictEqual(error.receipts, []);
    }),
  );

  it.effect("the revert is read with the errors of the other calls too", () =>
    Effect.gen(function* () {
      // The transfer fails with an error only the vault declares: that of a contract it calls.
      const signer = scripted({
        capabilities: () => Effect.succeed({ ...none, unattended: true }),
        submit: () => Effect.fail(new Reverted({ call: 0, data: overTheCap })),
      });
      const error = yield* Tx.submit([transfer, deposit]).pipe(
        Effect.flip,
        signer.provide,
        onChain(1),
      );
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 0);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
    }),
  );

  it.effect("and with those of the call that failed first", () =>
    Effect.gen(function* () {
      // Two errors of one signature: each contract has its own class for it.
      class PausedHere extends Err.make("Paused") {}
      class PausedThere extends Err.make("Paused") {}
      const here = {
        to: TOKEN,
        data: Fn.nonpayable("poke", { errors: [PausedHere] })(),
      };
      const there = {
        to: VAULT,
        data: Fn.nonpayable("poke", { errors: [PausedThere] })(),
      };
      const paused = "0x9e87fac8"; // Paused()
      const failingAt = (call: number) =>
        Tx.submit([here, there]).pipe(
          Effect.flip,
          scripted({
            capabilities: () => Effect.succeed({ ...none, unattended: true }),
            submit: () => Effect.fail(new Reverted({ call, data: paused })),
          }).provide,
          onChain(1),
          Effect.map((error) => {
            assert.instanceOf(error, Tx.Reverted);
            const to = [TOKEN, VAULT][call];
            assert.strictEqual(
              error.message,
              `The ${["first", "second"][call]} call, poke() at ${to}, reverted: Paused()`,
            );
            assert.strictEqual(Option.getOrUndefined(Call.callOf(error))?.to, to);
            return error.reason;
          }),
        );
      assert.instanceOf(yield* failingAt(0), PausedHere);
      assert.instanceOf(yield* failingAt(1), PausedThere);
    }),
  );

  it.effect("one call is the one that would revert, and an index of no call says nothing", () =>
    Effect.gen(function* () {
      const refusing = <const Calls extends ReadonlyArray<typeof transfer | typeof deposit>>(
        calls: Calls,
        call?: number,
      ) =>
        Tx.submit(calls).pipe(
          Effect.flip,
          scripted({
            capabilities: () => Effect.succeed({ ...none, atomic: "supported" }),
            submit: () =>
              Effect.fail(new Reverted({ data: overTheCap, ...(call !== undefined && { call }) })),
          }).provide,
          onChain(1),
          Effect.map((error) => {
            assert.instanceOf(error, Tx.Reverted);
            assert.instanceOf(error.reason, ExceededMaxDeposit);
            return "call" in error ? error.call : "none";
          }),
        );
      assert.strictEqual(yield* refusing([deposit]), 0);
      assert.strictEqual(yield* refusing([deposit], 3), 0);
      assert.strictEqual(yield* refusing([transfer, deposit], 1), 1);
      assert.strictEqual(yield* refusing([transfer, deposit], 2), "none");
      assert.strictEqual(yield* refusing([transfer, deposit], -1), "none");
    }),
  );

  it.effect("a signer that cannot say which call names none: the errors of all are read", () =>
    Effect.gen(function* () {
      const signer = scripted({
        capabilities: () => Effect.succeed({ ...none, atomic: "supported" }),
        submit: () => Effect.fail(new Reverted({ data: overTheCap })),
      });
      const error = yield* Tx.submit([transfer, deposit]).pipe(
        Effect.flip,
        signer.provide,
        onChain(1),
      );
      assert.instanceOf(error, Tx.Reverted);
      assert.isFalse("call" in error);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      assert.match(error.message, /^A call reverted: ERC4626ExceededMaxDeposit/);
      assert.isTrue(Option.isNone(Call.callOf(error)));
    }),
  );

  it.effect("two errors of one selector, with other fields: those of the call that failed", () =>
    Effect.gen(function* () {
      class TakenBy extends Err.make("Taken", { owner: Abi.address }) {}
      class TakenAt extends Err.make("Taken", { place: Abi.address }) {}
      const take = (error: typeof TakenBy | typeof TakenAt) => ({
        to: TOKEN,
        data: Fn.nonpayable("take", { errors: [error] })(),
      });
      const data = `${TakenBy.selector}${bob.slice(2).padStart(64, "0")}` as Hex.Hex;
      const failingAt = (call: number) =>
        Tx.submit([take(TakenBy), take(TakenAt)]).pipe(
          Effect.flip,
          scripted({
            capabilities: () => Effect.succeed({ ...none, unattended: true }),
            submit: () => Effect.fail(new Reverted({ call, data })),
          }).provide,
          onChain(1),
          Effect.map((error) => (error._tag === "TxReverted" ? error.reason : error)),
        );
      assert.propertyVal(yield* failingAt(0), "owner", bob);
      assert.propertyVal(yield* failingAt(1), "place", bob);
    }),
  );

  it.effect("a revert the node gave no data for is a plain one, with no data", () =>
    Effect.gen(function* () {
      const signer = scripted({
        submit: () => Effect.fail(new Reverted({ call: 0, data: undefined })),
      });
      const error = yield* Tx.submit(transfer).pipe(Effect.flip, signer.provide, onChain(1));
      assert.instanceOf(error, Tx.Reverted);
      assert.deepStrictEqual(
        [error.reason._tag, error.reason._tag === "RevertUnknown" && error.reason.data],
        ["RevertUnknown", "0x"],
      );
    }),
  );

  it.effect("every other failure of the signer is passed on as it is", () =>
    Effect.gen(function* () {
      const partial = new Tx.Partial({
        sent: { _tag: "Transactions", hashes: [], from: bob, chainId: 1 },
        receipts: [],
        failedAt: 1,
        cause: new Signer.Rejected({ message: "The user said no" }),
      });
      const signer = scripted({
        capabilities: () => Effect.succeed({ ...none, unattended: true }),
        submit: () => Effect.fail(partial),
      });
      const error = yield* Tx.submit([transfer, deposit]).pipe(
        Effect.flip,
        signer.provide,
        onChain(1),
      );
      assert.strictEqual(error, partial);
    }),
  );
});
