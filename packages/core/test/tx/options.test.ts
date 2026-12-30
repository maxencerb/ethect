import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, type Signer, Transport, Tx } from "../../src/index.ts";
import * as MockChain from "../harness/mockChain.ts";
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
      assert.strictEqual(signer.asked.submits[0]?.fields, fields);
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
        signer.asked.submits.map((request) => request.fields),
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
      assert.strictEqual(signer.asked.submits[0]?.fields, given);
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
      assert.deepStrictEqual([request?.from, request?.fields], [carol, fields]);
    }),
  );
});

describe("Tx options piped on Tx.send", () => {
  const block = `0x${"bb".repeat(32)}`;
  const receipt = {
    transactionHash: hashes.hashes[0],
    transactionIndex: "0x0",
    blockHash: block,
    blockNumber: "0x5",
    from: bob,
    to: TOKEN,
    cumulativeGasUsed: "0x5208",
    gasUsed: "0x5208",
    logs: [],
    logsBloom: "0x",
    status: "0x1",
  };

  /**
   * A node on chain 1 where every transaction is in block 5, and the head is block 16: what
   * `Tx.send` follows its sends on. It keeps the methods it was asked.
   */
  const mined = () => {
    const asked: Array<string> = [];
    const provide = Effect.provideService(
      Transport.Transport,
      Transport.Transport.of({
        request: (method) =>
          Effect.suspend((): Effect.Effect<unknown> => {
            asked.push(method);
            switch (method) {
              case "eth_chainId":
                return Effect.succeed("0x1");
              case "eth_getCode":
                return Effect.succeed("0xfe");
              case "eth_getTransactionReceipt":
                return Effect.succeed(receipt);
              case "eth_getBlockByNumber":
                return Effect.succeed(MockChain.blockOf(receipt));
              case "eth_blockNumber":
                return Effect.succeed("0x10");
              case "eth_getTransactionByHash":
                return Effect.succeed(null);
              default:
                return Effect.die(new Error(`The node was asked ${method}`));
            }
          }),
      }),
    );
    return { asked, provide };
  };

  it.effect("Tx.fields: the fields of the transaction sent", () =>
    Effect.gen(function* () {
      const signer = taking();
      const node = mined();
      const fields = { nonce: 7, maxFeePerGas: 9n };
      yield* Tx.send(transfer).pipe(Tx.fields(fields), signer.provide, node.provide);
      assert.deepStrictEqual(signer.asked.submits[0]?.fields, fields);
    }),
  );

  it.effect("Tx.from: the account that sends, and whose capabilities are asked", () =>
    Effect.gen(function* () {
      const signer = taking();
      const node = mined();
      yield* Tx.send([approve, transfer]).pipe(Tx.from(carol), signer.provide, node.provide);
      assert.strictEqual(signer.asked.submits[0]?.from, carol);
      assert.deepStrictEqual(signer.asked.capabilities, [[carol, 1]]);
    }),
  );

  it.effect('Tx.batch: "never" sends each call on its own, though the signer takes both', () =>
    Effect.gen(function* () {
      const signer = taking();
      const node = mined();
      const receipts = yield* Tx.send([approve, transfer]).pipe(
        Tx.batch("never"),
        signer.provide,
        node.provide,
      );
      assert.lengthOf(receipts, 2);
      assert.deepStrictEqual(
        signer.asked.submits.map((request) => request.calls.length),
        [1, 1],
      );
    }),
  );

  it.effect("Tx.capabilities: asked of the wallet with what is sent", () =>
    Effect.gen(function* () {
      const signer = taking({ paymasterService: { supported: true } });
      const node = mined();
      const url = "https://paymaster.example";
      yield* Tx.send(transfer).pipe(
        Tx.capabilities({ paymasterService: { url } }),
        signer.provide,
        node.provide,
      );
      assert.deepStrictEqual(signer.asked.submits[0]?.capabilities, {
        paymasterService: { url },
      });
    }),
  );

  it.effect("Tx.confirmations: how deep the wait looks before it gives the receipt", () =>
    Effect.gen(function* () {
      const signer = taking();
      // one confirmation, the default: the receipt is enough, and no head is asked for
      const shallow = mined();
      yield* Tx.send(transfer).pipe(signer.provide, shallow.provide);
      assert.notInclude(shallow.asked, "eth_blockNumber");
      // three: the head is asked for, to count the blocks over the receipt's
      const deep = mined();
      yield* Tx.send(transfer).pipe(Tx.confirmations(3), signer.provide, deep.provide);
      assert.include(deep.asked, "eth_blockNumber");
    }),
  );

  it.effect("the keys of Tx.send win over what is piped", () =>
    Effect.gen(function* () {
      const signer = taking({ paymasterService: { supported: true } });
      const node = mined();
      const given = {
        fields: { nonce: 8 },
        from: bob,
        batch: "auto" as const,
        capabilities: { paymasterService: { url: "https://given.example" } },
        confirmations: 1,
      };
      yield* Tx.send([approve, transfer], given).pipe(
        Tx.fields({ nonce: 7 }),
        Tx.from(carol),
        Tx.batch("never"),
        Tx.capabilities({ paymasterService: { url: "https://piped.example" } }),
        Tx.confirmations(3),
        signer.provide,
        node.provide,
      );
      const [request] = signer.asked.submits;
      assert.lengthOf(signer.asked.submits, 1);
      assert.strictEqual(request?.calls.length, 2);
      assert.strictEqual(request?.from, bob);
      assert.deepStrictEqual(request?.fields, given.fields);
      assert.deepStrictEqual(request?.capabilities, given.capabilities);
      assert.notInclude(node.asked, "eth_blockNumber");
    }),
  );
});

describe("Tx options: a key given as undefined", () => {
  // Only a program whose compiler does not say `exactOptionalPropertyTypes` writes one: it is not
  // set, and what is piped holds, as for the options of a read.
  const unset = <O>(options: O) => options as unknown as Record<string, never>;

  it.effect("is not set: what is piped holds, for each verb", () =>
    Effect.gen(function* () {
      const signer = taking();
      yield* Tx.submit(transfer, unset({ from: undefined, fields: undefined })).pipe(
        Tx.from(carol),
        Tx.fields({ nonce: 3 }),
        signer.provide,
        onChain(1),
      );
      const [request] = signer.asked.submits;
      assert.deepStrictEqual([request?.from, request?.fields], [carol, { nonce: 3 }]);
      const steps = yield* Tx.plan([approve, transfer], unset({ batch: undefined })).pipe(
        Tx.batch("never"),
        signer.provide,
        onChain(1),
      );
      assert.deepStrictEqual(
        steps.map((step) => step.calls.length),
        [1, 1],
      );
    }),
  );

  it.effect("piped nearer, it does not undo what is piped further out", () =>
    Effect.gen(function* () {
      const signer = taking();
      yield* Tx.submit(transfer).pipe(
        Tx.from(undefined as unknown as Address.Address),
        Tx.from(carol),
        signer.provide,
        onChain(1),
      );
      assert.strictEqual(signer.asked.submits[0]?.from, carol);
    }),
  );
});
