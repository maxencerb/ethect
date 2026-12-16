import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, type Signer, Tx } from "../../src/index.ts";
import { Token } from "../contract/definitions.ts";
import { onChain, scripted } from "./kit.ts";

// Each way to send, said by its word around what sends: what is piped holds for every send
// inside, and the same key given to the verb wins over it.

const TOKEN = `0x${"70".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;
const carol = `0x${"c0".repeat(20)}` as Address.Address;

const transfer = { to: TOKEN, data: Token.transfer(bob, 2n) };
const approve = { to: TOKEN, data: Token.approve(bob, 1n) };

const hashes: Tx.Pending = {
  _tag: "Transactions",
  hashes: [`0x${"11".repeat(32)}`],
  from: bob,
  chainId: 1,
};

const none: Signer.Capabilities = { atomic: "unsupported", unattended: false, all: {} };

/** A signer that takes everything, can send several calls at once, and has the capabilities given. */
const taking = (all: Signer.Capabilities["all"] = {}) =>
  scripted({
    capabilities: () => Effect.succeed({ ...none, atomic: "supported", all }),
    submit: () => Effect.succeed(hashes),
  });

describe("Tx.fields", () => {
  it.effect("piped, they are the fields of the transaction sent inside", () =>
    Effect.gen(function* () {
      const signer = taking();
      const fields = { nonce: 7, maxFeePerGas: 9n };
      yield* Tx.submit(transfer).pipe(Tx.fields(fields), signer.provide, onChain(1));
      assert.strictEqual(signer.asked.submits[0]?.transaction, fields);
    }),
  );

  it.effect("they hold for every send of a program", () =>
    Effect.gen(function* () {
      const signer = taking();
      const fields = { gas: 50_000n };
      yield* Effect.gen(function* () {
        yield* Tx.submit(transfer);
        yield* Tx.submit(approve);
      }).pipe(Tx.fields(fields), signer.provide, onChain(1));
      assert.deepStrictEqual(
        signer.asked.submits.map((request) => request.transaction),
        [fields, fields],
      );
    }),
  );

  it.effect("the key of the verb wins over what is piped", () =>
    Effect.gen(function* () {
      const signer = taking();
      const given = { nonce: 8 };
      yield* Tx.submit(transfer, { fields: given }).pipe(
        Tx.fields({ nonce: 7 }),
        signer.provide,
        onChain(1),
      );
      assert.strictEqual(signer.asked.submits[0]?.transaction, given);
    }),
  );
});

describe("Tx.from", () => {
  it.effect("piped, it is the account that sends inside", () =>
    Effect.gen(function* () {
      const signer = taking();
      yield* Tx.submit(transfer).pipe(Tx.from(carol), signer.provide, onChain(1));
      assert.strictEqual(signer.asked.submits[0]?.from, carol);
      const [step] = yield* Tx.plan(transfer).pipe(Tx.from(carol), signer.provide, onChain(1));
      assert.strictEqual(step?.from, carol);
    }),
  );

  it.effect("the key of the verb wins over what is piped", () =>
    Effect.gen(function* () {
      const signer = taking();
      yield* Tx.submit(transfer, { from: bob }).pipe(Tx.from(carol), signer.provide, onChain(1));
      assert.strictEqual(signer.asked.submits[0]?.from, bob);
    }),
  );
});

describe("Tx.capabilities", () => {
  const url = "https://paymaster.example";

  it.effect("piped, they are asked of the wallet for what is sent inside", () =>
    Effect.gen(function* () {
      const signer = taking({ paymasterService: { supported: true } });
      yield* Tx.submit(transfer).pipe(
        Tx.capabilities({ paymasterService: { url } }),
        signer.provide,
        onChain(1),
      );
      assert.deepStrictEqual(signer.asked.submits[0]?.capabilities, {
        paymasterService: { url },
      });
    }),
  );

  it.effect("the key of the verb wins over what is piped", () =>
    Effect.gen(function* () {
      const signer = taking({ paymasterService: { supported: true } });
      const other = "https://other.example";
      yield* Tx.submit(transfer, { capabilities: { paymasterService: { url: other } } }).pipe(
        Tx.capabilities({ paymasterService: { url } }),
        signer.provide,
        onChain(1),
      );
      assert.deepStrictEqual(signer.asked.submits[0]?.capabilities, {
        paymasterService: { url: other },
      });
    }),
  );
});

describe("Tx.batch", () => {
  /** How many steps, and of how many calls each. */
  const sizes = (steps: ReadonlyArray<Tx.Step>) => steps.map((step) => step.calls.length);

  it.effect('piped "never", each call is its own step, though the signer could take both', () =>
    Effect.gen(function* () {
      const signer = taking();
      const alone = yield* Tx.plan([approve, transfer]).pipe(signer.provide, onChain(1));
      assert.deepStrictEqual(sizes(alone), [2]);
      const piped = yield* Tx.plan([approve, transfer]).pipe(
        Tx.batch("never"),
        signer.provide,
        onChain(1),
      );
      assert.deepStrictEqual(sizes(piped), [1, 1]);
    }),
  );

  it.effect("the key of the verb wins over what is piped", () =>
    Effect.gen(function* () {
      const signer = taking();
      const steps = yield* Tx.plan([approve, transfer], { batch: "auto" }).pipe(
        Tx.batch("never"),
        signer.provide,
        onChain(1),
      );
      assert.deepStrictEqual(sizes(steps), [2]);
    }),
  );
});

describe("Tx options: the nearest wins", () => {
  it.effect("an option piped inside wins over the same one piped outside", () =>
    Effect.gen(function* () {
      const signer = taking();
      yield* Effect.gen(function* () {
        yield* Tx.submit(transfer).pipe(Tx.from(bob));
        yield* Tx.submit(approve);
      }).pipe(Tx.from(carol), signer.provide, onChain(1));
      assert.deepStrictEqual(
        signer.asked.submits.map((request) => request.from),
        [bob, carol],
      );
    }),
  );

  it.effect("options of different words add up", () =>
    Effect.gen(function* () {
      const signer = taking();
      const fields = { nonce: 3 };
      yield* Tx.submit(transfer).pipe(
        Tx.fields(fields),
        Tx.from(carol),
        signer.provide,
        onChain(1),
      );
      const [request] = signer.asked.submits;
      assert.deepStrictEqual([request?.from, request?.transaction], [carol, fields]);
    }),
  );
});
