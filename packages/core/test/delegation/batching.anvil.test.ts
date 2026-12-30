import { assert } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Logger, Redacted, References } from "effect";
import { Address, Call, Delegation, Signer, SignOnly, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { ExceededMaxDeposit, Probe, Token } from "../contract/definitions.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import { basic, simple7702 } from "../fixtures/delegates.ts";
import { hurriedAnvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { glamsterdam } from "../harness/glamsterdam.ts";
import { TestSigner } from "../../src/testing.ts";
import { Alice, alice, ANVIL, bob, carol, keyOf } from "../signer/local/kit.ts";
import { CAP, fees, more, quickly, setup } from "../tx/kit.ts";
import {
  Basic,
  Batching,
  chain,
  delegateOf,
  deployed,
  deposit,
  found,
  oneByOne,
  paramsOf,
} from "./kit.ts";

/** What a submit gives when it gives hashes: a signer with a key gives nothing else. */
const submitted = <E, R>(submit: Effect.Effect<Tx.Pending, E, R>) =>
  Effect.map(submit, (pending) => pending as Tx.Transactions);

/** Calls of anvil's first account to run as one, whatever its signer says it can do. */
const stepOf = (calls: ReadonlyArray<Call.Call<any, any, any>>): Tx.Step<any, any> => ({
  _tag: "Calls",
  calls,
  atomic: true,
  from: alice.address,
  chainId: ANVIL,
});

hurriedAnvil("a signer that batches", (it) => {
  it.effect("sends calls as one transaction, and delegates in the first", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      const nonce = yield* Eth.getTransactionCount(kit.alice, "latest");
      assert.strictEqual(yield* delegateOf(kit.alice), undefined);

      const first = yield* submitted(Tx.submit(deposit(kit, 40n)));
      assert.strictEqual(first.hashes.length, 1);
      assert.isTrue(first.atomic);
      const receipts = yield* Tx.wait(first);
      assert.deepStrictEqual(
        receipts.map(({ status, from, to }) => ({ status, from, to })),
        [{ status: "success", from: kit.alice, to: kit.alice }],
      );
      const [sent] = yield* found(first);
      assert.strictEqual(sent!.type, "eip7702");
      assert.deepStrictEqual(
        sent!.authorizationList!.map(({ address, chainId, nonce }) => ({
          address,
          chainId,
          nonce,
        })),
        [{ address: simple7702.address, chainId: BigInt(ANVIL), nonce: BigInt(nonce + 1) }],
      );
      assert.strictEqual(yield* delegateOf(kit.alice), simple7702.address);
      // the transaction took a nonce, and the authorization another
      assert.strictEqual(yield* Eth.getTransactionCount(kit.alice, "latest"), nonce + 2);

      // from then on it is an ordinary transaction, that carries nothing
      const second = yield* submitted(Tx.submit(deposit(kit, 20n)));
      assert.deepStrictEqual(second.nonces, [nonce + 2]);
      yield* Tx.wait(second);
      const [ordinary] = yield* found(second);
      assert.strictEqual(ordinary!.type, "eip1559");
      assert.strictEqual(yield* Token(kit.vault).balanceOf(kit.alice), 60n);
      assert.strictEqual(yield* Eth.getTransactionCount(kit.alice, "latest"), nonce + 3);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("a batch that waits is sped up as one, with its authorization", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      yield* Chain.automine(false);
      const pending = yield* submitted(Tx.submit(deposit(kit, 40n)));
      const raised = yield* Tx.speedUp(pending);
      assert.isTrue(raised.atomic);
      assert.deepStrictEqual(raised.others, [pending.hashes]);
      yield* Anvil.mine();
      // the wait for what was replaced looks for 15 seconds: see test/tx/follow.test.ts
      const [receipt] = yield* Tx.wait(raised);
      assert.strictEqual(receipt!.transactionHash, raised.hashes[0]);
      assert.strictEqual(yield* Token(kit.vault).balanceOf(kit.alice), 40n);
      assert.strictEqual(yield* delegateOf(kit.alice), simple7702.address);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("Tx.send gives the one receipt of the calls, after one signature", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      const steps = yield* Tx.plan(deposit(kit, 40n));
      assert.deepStrictEqual(
        steps.map(({ atomic, calls }) => [atomic, calls.length]),
        [[true, 2]],
      );
      const receipts = yield* Tx.send(deposit(kit, 40n), { batch: "atomic" });
      assert.strictEqual(receipts.length, 1);
      assert.strictEqual(yield* Token(kit.vault).balanceOf(kit.alice), 40n);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect(
    "asks for the code of the account, and for its gas with the authorization and without",
    () =>
      Effect.gen(function* () {
        const kit = yield* chain;
        const calls = deposit(kit, 10n);
        const counter = Counting.make();
        // over one transport, where the chain and the nonce are asked once for both. What the
        // wait asks is not counted
        const once = Effect.gen(function* () {
          const from = counter.requests.length;
          const pending = yield* Tx.submit(calls);
          const asked = counter.requests.slice(from);
          yield* Tx.wait(pending);
          return asked;
        });
        const [first, second, third] = yield* Effect.all([once, once, once]).pipe(counter.provide);
        assert.deepStrictEqual(first.map(({ method }) => method).sort(), [
          "eth_chainId",
          "eth_estimateGas",
          "eth_estimateGas",
          "eth_getBlockByNumber",
          "eth_getCode",
          "eth_getCode",
          "eth_getCode",
          "eth_getTransactionCount",
          "eth_maxPriorityFeePerGas",
          "eth_sendRawTransaction",
        ]);
        assert.deepStrictEqual(paramsOf(first, "eth_getCode"), [
          // the contract of the first call: once for the three
          [Address.checksum(kit.token), "pending"],
          [Address.checksum(kit.alice), "latest"],
          [Address.checksum(simple7702.address), "latest"],
        ]);
        const lists = paramsOf(first, "eth_estimateGas").map(
          ([request]) => "authorizationList" in (request as object),
        );
        assert.deepStrictEqual(new Set(lists), new Set([false, true]));

        // once it delegates: its code, and what any transaction asks
        const ordinary = [
          "eth_estimateGas",
          "eth_getBlockByNumber",
          "eth_getCode",
          "eth_getTransactionCount",
          "eth_maxPriorityFeePerGas",
          "eth_sendRawTransaction",
        ];
        assert.deepStrictEqual(second.map(({ method }) => method).sort(), ordinary);
        assert.deepStrictEqual(third.map(({ method }) => method).sort(), ordinary);
      }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("sends one call as it did, and calls planned one by one", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      const counter = Counting.make();
      const calls = deposit(kit, 10n);
      yield* Tx.send(calls[0]).pipe(counter.provide);
      const receipts = yield* Tx.send(calls, { batch: "never" }).pipe(counter.provide);
      assert.deepStrictEqual(
        receipts.map(({ to }) => to),
        [kit.token, kit.vault],
      );
      // the contracts of the calls, and never the code of the account
      const looked = paramsOf(counter.requests, "eth_getCode").map(([address]) => address);
      assert.deepStrictEqual(
        new Set(looked),
        new Set([kit.token, kit.vault].map((address) => Address.checksum(address))),
      );
      assert.strictEqual(yield* delegateOf(kit.alice), undefined);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("sends the ether of each call", () =>
    Effect.gen(function* () {
      yield* deployed;
      const [dave, erin] = [`0x${"d1".repeat(20)}`, `0x${"e1".repeat(20)}`] as [
        Address.Address,
        Address.Address,
      ];
      yield* Tx.send([
        { to: dave, value: 5n },
        { to: erin, value: 7n },
      ]);
      assert.deepStrictEqual(
        yield* Effect.all([Eth.getBalance(dave, "latest"), Eth.getBalance(erin, "latest")]),
        [5n, 7n],
      );
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("can, without asking a node, for the accounts whose key it holds", () =>
    Effect.gen(function* () {
      const signer = yield* Signer.Sender;
      const counter = Counting.make();
      const can = yield* signer.capabilities(alice.address, ANVIL).pipe(counter.provide);
      assert.deepStrictEqual(can, { atomic: "supported", unattended: true, all: {} });
      assert.deepStrictEqual(counter.requests, []);
    }).pipe(Effect.provide(Batching)),
  );

  it.effect("two batches at once: both go out, at nonces of their own", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      const nonce = yield* Eth.getTransactionCount(kit.alice, "latest");
      const pay = (value: bigint) => [
        { to: bob.address, value },
        { to: carol.address, value },
      ];
      const pending = yield* Effect.all(
        [submitted(Tx.submit(pay(1n))), submitted(Tx.submit(pay(2n)))],
        { concurrency: "unbounded" },
      ).pipe(oneByOne);
      yield* Effect.forEach(pending, (pending) => Tx.wait(pending));
      const sent = (yield* Effect.forEach(pending, found)).flat();
      // whether the second found the delegation of the first is a matter of time: its nonces hold
      const taken = sent.reduce(
        (sum, { authorizationList }) => sum + (authorizationList ? 2 : 1),
        0,
      );
      assert.strictEqual(yield* Eth.getTransactionCount(kit.alice, "latest"), nonce + taken);
      assert.strictEqual(yield* delegateOf(kit.alice), simple7702.address);
    }).pipe(Effect.provide(Batching), quickly),
  );
});

hurriedAnvil("one call of the account to itself", (it) => {
  /** A contract of one's own, with a batch function of its own that nothing here calls. */
  const probing = Effect.fnUntraced(function* () {
    const kit = yield* chain;
    const address = yield* deploy(ProbeCode);
    const Own = Alice.pipe(
      Delegation.batching({ address, encode: () => Effect.succeed("0x12345678" as const) }),
    );
    return { ...kit, address, Own, itself: Probe(kit.alice) };
  });

  it.effect("is sent as it is, and delegates when the account runs nothing", () =>
    Effect.gen(function* () {
      const { alice, address, Own, itself } = yield* probing();
      yield* Effect.gen(function* () {
        for (const [value, type] of [
          [7n, "eip7702"],
          [8n, "eip1559"],
        ] as const) {
          const call = itself.set(value);
          const pending = yield* submitted(Tx.submit(call));
          const [receipt] = yield* Tx.wait(pending);
          assert.deepStrictEqual([receipt!.status, receipt!.logs.length], ["success", 1]);
          const [sent] = yield* found(pending);
          assert.deepStrictEqual(
            [sent!.type, sent!.to, sent!.input],
            [type, alice, (yield* Call.encode(call)).data],
          );
          assert.strictEqual(yield* itself.value(), value);
          assert.strictEqual(yield* delegateOf(alice), address);
        }
      }).pipe(Effect.provide(Own));
    }).pipe(quickly),
  );

  it.effect("delegates again after the account stopped", () =>
    Effect.gen(function* () {
      const { alice, address, Own, itself } = yield* probing();
      yield* Effect.gen(function* () {
        yield* Tx.send(itself.set(1n));
        yield* Delegation.revoke;
        assert.strictEqual(yield* delegateOf(alice), undefined);
        yield* Tx.send(itself.set(2n));
        assert.strictEqual(yield* delegateOf(alice), address);
        assert.strictEqual(yield* itself.value(), 2n);
      }).pipe(Effect.provide(Own));
    }).pipe(quickly),
  );

  it.effect("is refused as a batch is, when the account runs another contract", () =>
    Effect.gen(function* () {
      const { alice, address, Own, itself } = yield* probing();
      // it takes any function it does not have, and does nothing
      yield* Delegation.set(simple7702.address).pipe(Effect.provide(Alice));
      const counter = Counting.make();
      const sends = [
        Effect.asVoid(Tx.send(itself.set(3n))),
        Effect.asVoid(Tx.send([itself.set(3n)], { batch: "atomic" })),
        Effect.asVoid(
          Tx.send([itself.set(3n), { to: bob.address, value: 1n }], { batch: "atomic" }),
        ),
      ];
      for (const send of sends) {
        const error = yield* Effect.flip(send).pipe(counter.provide, Effect.provide(Own));
        assert(error._tag === "TxUnsupported");
        assert.strictEqual(error.reason._tag, "Atomic");
        assert.include(
          error.message,
          `${alice} delegates to ${simple7702.address} already, and not to ${address}`,
        );
      }
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);
      assert.strictEqual(yield* delegateOf(alice), simple7702.address);
    }).pipe(quickly),
  );

  it.effect("goes to the other contract when the send says so, or with the signer alone", () =>
    Effect.gen(function* () {
      const { alice, address, itself } = yield* probing();
      // the contract of the signer is not even there
      const Absent = Alice.pipe(
        Delegation.batching(Delegation.erc7821(`0x${"9b".repeat(20)}` as Address.Address)),
      );
      yield* Tx.send(itself.set(3n)).pipe(Tx.delegate(address), Effect.provide(Absent));
      assert.strictEqual(yield* delegateOf(alice), address);
      assert.strictEqual(yield* itself.value(), 3n);
      yield* Tx.send(itself.set(4n)).pipe(Effect.provide(Alice));
      assert.strictEqual(yield* itself.value(), 4n);
    }).pipe(quickly),
  );

  it.effect("by a contract that writes less than a function, fails, and so does a batch", () =>
    Effect.gen(function* () {
      const { alice, address, itself } = yield* probing();
      const counter = Counting.make();
      for (const data of ["0x", "0x123456"] as const) {
        const Short = Alice.pipe(
          Delegation.batching({ address, encode: () => Effect.succeed(data) }),
        );
        for (const calls of [[itself.set(1n)], [itself.set(1n), itself.set(2n)]]) {
          const error = yield* Effect.flip(Tx.send(calls)).pipe(
            counter.provide,
            Effect.provide(Short),
          );
          assert(error._tag === "SignerError");
          assert.include(error.message, `the delegate ${address} gave ${data}, which calls no`);
        }
      }
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);
      assert.strictEqual(yield* delegateOf(alice), undefined);
    }).pipe(quickly),
  );

  it.effect("is not sent when the contract is not on the chain", () =>
    Effect.gen(function* () {
      const { alice } = yield* setup;
      const counter = Counting.make();
      const error = yield* Effect.flip(Tx.send(Probe(alice).set(1n))).pipe(counter.provide);
      assert(error._tag === "TxUnsupported");
      assert.match(error.message, new RegExp(`no contract at ${simple7702.address} on chain`));
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("of ether, and no data, is a payment: the account delegates to nothing", () =>
    Effect.gen(function* () {
      const { alice } = yield* chain;
      yield* Tx.send({ to: alice, value: 1n });
      assert.strictEqual(yield* delegateOf(alice), undefined);
    }).pipe(Effect.provide(Batching), quickly),
  );
});

hurriedAnvil("a batch that is refused once something was sent", (it) => {
  it.effect("its calls go one by one, each with its own fields", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      const code = yield* deploy(ProbeCode);
      const authorization = yield* Signer.signAuthorization(code).pipe(
        Effect.provide(SignOnly.privateKey(keyOf(bob))),
      );
      const before = yield* Eth.getBalance(carol.address, "latest");
      // the account of bob has the code of the probe from the second transaction on
      const receipts = yield* Tx.send(
        [
          { data: ProbeCode.creation },
          { to: bob.address, data: Probe.set(1n) },
          { to: carol.address, value: 1n },
        ],
        { fields: [{}, { authorizationList: [authorization] }, {}] },
      );
      assert.lengthOf(receipts, 3);
      assert.strictEqual(yield* Probe(bob.address).value(), 1n);
      assert.strictEqual((yield* Eth.getBalance(carol.address, "latest")) - before, 1n);
      assert.strictEqual(yield* delegateOf(kit.alice), undefined);
    }).pipe(Effect.provide(Batching), quickly),
  );
});

hurriedAnvil("a batch that reverts", (it) => {
  const reasonOf = (error: Tx.Reverted<unknown>) => [
    error.call,
    (error.reason as { readonly _tag: string } | undefined)?._tag,
  ];

  it.effect("is not sent, and says which call and why", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      const nonce = yield* Eth.getTransactionCount(kit.alice, "latest");
      const send = Tx.send(deposit(kit, CAP + 1n));
      for (const first of [true, false]) {
        const error = yield* send.pipe(
          Effect.catchTag("TxReverted", (error) => Effect.succeed(error)),
        );
        assert.isTrue(error instanceof Tx.Reverted);
        if (!(error instanceof Tx.Reverted)) return;
        assert.deepStrictEqual(reasonOf(error), [1, "ERC4626ExceededMaxDeposit"]);
        assert.isTrue(error.reason instanceof ExceededMaxDeposit);
        assert.deepStrictEqual(error.receipts, []);
        if (!first) return;
        // and the same once the account runs the code
        assert.strictEqual(yield* Eth.getTransactionCount(kit.alice, "latest"), nonce);
        yield* Tx.send(deposit(kit, 1n));
      }
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("and when it is mined, says it from its bytes run again", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      // with its gas set nothing is estimated: it is found once it is mined
      const send = Tx.send(deposit(kit, CAP + 1n), { fields: { gas: 500_000n } });
      for (const type of ["eip7702", "eip1559"]) {
        const error = yield* Effect.flip(send);
        assert.strictEqual(error._tag, "TxReverted");
        if (error._tag !== "TxReverted") return;
        assert.deepStrictEqual(reasonOf(error), [1, "ERC4626ExceededMaxDeposit"]);
        const [receipt] = error.receipts;
        assert.deepStrictEqual([receipt!.status, receipt!.type], ["reverted", type]);
        // what was delegated stays, though the calls did not go through
        assert.strictEqual(yield* delegateOf(kit.alice), simple7702.address);
      }
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("through ERC-7821 has the reason, and no call when the account does not say it", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      yield* Tx.send(deposit(kit, 1n));
      assert.strictEqual(yield* delegateOf(kit.alice), basic.address);
      for (const fields of [{}, { gas: 500_000n }]) {
        const error = yield* Effect.flip(Tx.send(deposit(kit, CAP + 1n), { fields }));
        assert.strictEqual(error._tag, "TxReverted");
        if (error._tag !== "TxReverted") return;
        assert.deepStrictEqual(reasonOf(error), [undefined, "ERC4626ExceededMaxDeposit"]);
      }
    }).pipe(Effect.provide(Alice.pipe(Delegation.batching(Basic))), quickly),
  );
});

hurriedAnvil("what a signer that batches refuses", (it) => {
  /** The refusal of a submit, and whether anything was sent for it. */
  const refusal = (
    calls: ReadonlyArray<Call.Call<any, any, any>>,
    options: Tx.SubmitOptions = {},
  ) =>
    Effect.gen(function* () {
      const counter = Counting.make();
      const step = stepOf(calls);
      const error = yield* Effect.flip(Tx.submit(step, options)).pipe(counter.provide);
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);
      assert.strictEqual(error._tag, "TxUnsupported");
      return {
        ...(error._tag === "TxUnsupported" && {
          reason: error.reason._tag,
          message: error.message,
        }),
        methods: counter.requests.map(({ method }) => method).filter((m) => m !== "eth_chainId"),
      };
    });
  const pay = { to: bob.address, value: 1n };

  it.effect("calls that cannot be one, before a node is asked", () =>
    Effect.gen(function* () {
      const refused = [
        yield* refusal([pay, { data: "0x6001" }]),
        yield* refusal([pay, { to: Address.zero, value: 1n }]),
        yield* refusal([pay, pay], { fields: [{ gas: 1n }, { gas: 2n }] }),
      ];
      assert.deepStrictEqual(
        refused.map(({ reason, methods }) => [reason, methods]),
        [
          ["Atomic", []],
          ["Atomic", []],
          ["Atomic", []],
        ],
      );
      assert.match(refused[0]!.message!, /^A deployment cannot be one of several calls/);
      assert.match(refused[1]!.message!, /^A call to the zero address cannot be/);
      assert.match(refused[2]!.message!, /each call has transaction fields of its own/);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect(
    "an account that delegates to another contract is left as it is, and sends each call",
    () =>
      Effect.gen(function* () {
        const kit = yield* chain;
        yield* Anvil.setCode(kit.alice, Delegation.toCode(basic.address));
        const { reason, message, methods } = yield* refusal([pay, pay]);
        assert.strictEqual(reason, "Atomic");
        // the contract is looked for beside it, the first time on a chain
        assert.deepStrictEqual(methods, ["eth_getCode", "eth_getCode"]);
        assert.match(message!, new RegExp(`delegates to ${basic.address} already`));
        const receipts = yield* Tx.send(deposit(kit, 10n));
        assert.deepStrictEqual(
          receipts.map(({ to }) => to),
          [kit.token, kit.vault],
        );
        assert.strictEqual(yield* delegateOf(kit.alice), basic.address);
        // asked for one transaction or none, it is none
        const error = yield* Effect.flip(Tx.send(deposit(kit, 10n), { batch: "atomic" }));
        assert.strictEqual(error._tag, "TxUnsupported");
        // until it is told to
        yield* Tx.send(deposit(kit, 10n), { batch: "atomic" }).pipe(
          Tx.delegate(simple7702.address),
        );
        assert.strictEqual(yield* delegateOf(kit.alice), simple7702.address);
      }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("a contract is no account that delegates", () =>
    Effect.gen(function* () {
      yield* deployed;
      yield* Anvil.setCode(alice.address, "0x6001");
      const { reason, message } = yield* refusal([pay, pay]);
      assert.strictEqual(reason, "Atomic");
      assert.match(message!, /is a contract: it runs no batch/);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("a delegate that is not on the chain: the account would run nothing", () =>
    Effect.gen(function* () {
      const kit = yield* setup;
      const { reason, message, methods } = yield* refusal([pay, pay]);
      assert.strictEqual(reason, "Atomic");
      assert.match(message!, new RegExp(`no contract at ${simple7702.address} on chain ${ANVIL}`));
      // the account once, and the contract three times: a node may be behind
      assert.deepStrictEqual(methods, Array(4).fill("eth_getCode"));
      // Tx.send goes on, a transaction per call, and says why at the level of debug
      const logs: Array<string> = [];
      const counter = Counting.make();
      const receipts = yield* Tx.send(deposit(kit, 10n)).pipe(
        counter.provide,
        Effect.provide(
          Logger.layer([Logger.map(Logger.formatLogFmt, (line) => void logs.push(line))]),
        ),
        Effect.provideService(References.MinimumLogLevel, "Debug"),
      );
      assert.strictEqual(receipts.length, 2);
      const said = logs.filter((line) => line.includes("go one by one"));
      assert.lengthOf(said, 1);
      assert.include(said[0], `There is no contract at ${simple7702.address}`);
      // it is not waited for again
      const asked = paramsOf(counter.requests, "eth_getCode").filter(
        ([address]) => (address as string).toLowerCase() === simple7702.address,
      );
      assert.lengthOf(asked, 1);
      // what the account runs is said first: the owner can do something about it
      yield* Anvil.setCode(kit.alice, Delegation.toCode(basic.address));
      assert.include((yield* refusal([pay, pay])).message, `delegates to ${basic.address} already`);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("another delegate asked for the same transaction", () =>
    Effect.gen(function* () {
      yield* deployed;
      const { reason, message } = yield* refusal([pay, pay]).pipe(Tx.delegate(basic.address));
      assert.strictEqual(reason, "Atomic");
      assert.match(message!, new RegExp(`asked to delegate to ${basic.address}$`));
    }).pipe(Effect.provide(Batching), quickly),
  );
});

hurriedAnvil(
  "a chain without EIP-7702",
  (it) => {
    it.effect("takes the calls one by one, and no batch: whether the gas is measured or set", () =>
      Effect.gen(function* () {
        const kit = yield* chain;
        const receipts = yield* Tx.send(deposit(kit, 10n));
        assert.deepStrictEqual(
          receipts.map(({ to }) => to),
          [kit.token, kit.vault],
        );
        const nonce = yield* Eth.getTransactionCount(kit.alice, "latest");
        for (const fields of [{}, { gas: 500_000n }]) {
          const none = Tx.send(deposit(kit, 10n), { batch: "atomic", fields });
          const error = yield* Effect.flip(none);
          assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Atomic");
        }
        const alone = yield* Effect.flip(Delegation.set(simple7702.address));
        assert.strictEqual(alone._tag === "TxUnsupported" && alone.reason._tag, "Gas");
        assert.include(alone.message, "no account delegates on this chain (EIP-7702)");
        assert.strictEqual(yield* Eth.getTransactionCount(kit.alice, "latest"), nonce);
      }).pipe(Effect.provide(Batching), quickly),
    );
  },
  { args: ["--hardfork", "cancun"] },
);

hurriedAnvil("a batch and the nonces of its account", (it) => {
  it.effect("goes out behind the transactions the account has waiting", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      yield* Chain.automine(false);
      const waiting = yield* submitted(Tx.submit({ to: bob.address, value: 1n }));
      const pending = yield* submitted(Tx.submit(deposit(kit, 10n)));
      const after = yield* submitted(Tx.submit({ to: bob.address, value: 2n }));
      const [nonce] = waiting.nonces as [number];
      // the batch takes two: the transaction after it starts past both
      assert.deepStrictEqual([pending.nonces, after.nonces], [[nonce + 1], [nonce + 3]]);
      const [sent] = yield* found(pending);
      assert.strictEqual(sent!.authorizationList![0]!.nonce, BigInt(nonce + 2));
      yield* Chain.mine();
      yield* Tx.wait(pending);
      assert.strictEqual(yield* delegateOf(kit.alice), simple7702.address);
      // anvil never takes out of its queue what waits behind an authorization: its nonce is the
      // one the account is at now
      assert.strictEqual(yield* Eth.getTransactionCount(kit.alice, "latest"), nonce + 3);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("is replaced with what it went out with, and higher fees", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      yield* Chain.automine(false);
      const calls = deposit(kit, 10n);
      const first = yield* submitted(Tx.submit(calls, { fields: fees }));
      const [went] = first.fields as ReadonlyArray<Tx.Fields>;
      const again = yield* submitted(Tx.submit(calls, { fields: { ...went, ...more } }));
      assert.deepStrictEqual(again.nonces, first.nonces);
      const [sent] = yield* found(again);
      // the authorization it had, once
      assert.strictEqual(sent!.authorizationList!.length, 1);
      assert.deepStrictEqual(again.fields?.[0]?.authorizationList, went!.authorizationList);
      const next = yield* submitted(Tx.submit({ to: bob.address, value: 1n }));
      assert.deepStrictEqual(next.nonces, [first.nonces![0]! + 2]);
      yield* Chain.mine();
      yield* Tx.wait(again);
      assert.strictEqual(yield* Eth.getTransactionCount(kit.alice, "latest"), next.nonces![0]);
      assert.strictEqual(yield* Token(kit.vault).balanceOf(kit.alice), 10n);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("cancelled, gives back the nonce of its authorization", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      yield* Chain.automine(false);
      const first = yield* submitted(Tx.submit(deposit(kit, 10n), { fields: fees }));
      const [nonce] = first.nonces as [number];
      const cancel = yield* submitted(
        Tx.submit({ to: kit.alice, value: 0n }, { fields: { nonce, ...more } }),
      );
      const next = yield* submitted(Tx.submit({ to: bob.address, value: 1n }));
      assert.deepStrictEqual([cancel.nonces, next.nonces], [[nonce], [nonce + 1]]);
      yield* Chain.mine();
      yield* Tx.wait(next);
      assert.strictEqual(yield* delegateOf(kit.alice), undefined);
    }).pipe(Effect.provide(Batching), quickly),
  );
});

hurriedAnvil("batching, over other signers", (it) => {
  it.effect("several keys: each account delegates for itself", () =>
    Effect.gen(function* () {
      yield* deployed;
      const pay = [
        { to: carol.address, value: 1n },
        { to: carol.address, value: 2n },
      ];
      for (const { address } of [alice, bob]) {
        const [receipt] = yield* Tx.send(pay, { from: address, batch: "atomic" });
        assert.strictEqual(receipt!.to, address);
        assert.strictEqual(yield* delegateOf(address), simple7702.address);
      }
    }).pipe(
      Effect.provide(
        Signer.all([Signer.privateKey(keyOf(alice)), Signer.privateKey(keyOf(bob))]).pipe(
          Delegation.batching(Delegation.simple7702),
        ),
      ),
      quickly,
    ),
  );

  it.effect("an account whose signer signs no authorization is sent for as it was", () =>
    Effect.gen(function* () {
      yield* deployed;
      const pay = [
        { to: carol.address, value: 1n },
        { to: carol.address, value: 2n },
      ];
      const signer = yield* Signer.Sender;
      const { atomic } = yield* signer.capabilities(alice.address, ANVIL);
      assert.strictEqual(atomic, "unsupported");
      // even when it runs the code of the delegate
      yield* Anvil.setCode(alice.address, Delegation.toCode(simple7702.address));
      const error = yield* Effect.flip(Tx.submit(stepOf(pay)));
      assert.strictEqual(error._tag, "TxUnsupported");
      assert.match(error.message, /^A local signer sends one transaction per call/);
    }).pipe(
      Effect.provide(
        // the keys of alice for its transactions, and those of bob for authorizations
        Layer.merge(
          Alice,
          Layer.effect(
            Signer.Authorizer,
            Signer.Authorizer.pipe(Effect.provide(SignOnly.privateKey(keyOf(bob)))),
          ),
        ).pipe(Delegation.batching(Delegation.simple7702)),
      ),
      quickly,
    ),
  );
});

hurriedAnvil("a wallet beside a key", (it) => {
  it.effect("batches as it did: only the account whose key is held runs the delegate", () =>
    Effect.gen(function* () {
      yield* deployed;
      const pay = [
        { to: carol.address, value: 1n },
        { to: carol.address, value: 2n },
      ];
      const counter = Counting.make();
      const [ofWallet] = yield* Tx.send(pay, { from: bob.address, batch: "atomic" }).pipe(
        counter.provide,
      );
      // the wallet ran the calls its own way: the account delegates to nothing, and nobody asked
      assert.strictEqual(ofWallet!.from, bob.address);
      assert.strictEqual(yield* delegateOf(bob.address), undefined);
      const asked = paramsOf(counter.requests, "eth_getCode").map(([address]) => address);
      assert.notInclude(asked, Address.checksum(simple7702.address));
      yield* Tx.send(pay, { from: alice.address, batch: "atomic" });
      assert.strictEqual(yield* delegateOf(alice.address), simple7702.address);
    }).pipe(
      Effect.provide(
        Signer.all([
          Signer.privateKey(keyOf(alice)),
          TestSigner.layer({ accounts: [bob.address], atomic: "supported" }),
        ]).pipe(Delegation.batching(Delegation.simple7702)),
      ),
      quickly,
    ),
  );
});

/** What carol has: it says whether the calls that pay carol ran. */
const paid = Eth.getBalance(carol.address, "latest");

for (const [when, options] of [
  ["", {}],
  [", since Glamsterdam", glamsterdam],
] as const) {
  hurriedAnvil(
    `a batch behind a delegation that is on its way${when}`,
    (it) => {
      const pay = [
        { to: carol.address, value: 1n },
        { to: carol.address, value: 2n },
      ];

      /** Mines what is pending, then `waiting`: anvil leaves in its queue what waited for an authorization. */
      const mineBehind = Effect.fnUntraced(function* (waiting: Tx.Transactions) {
        const [hash] = waiting.hashes;
        const raw = yield* Eth.getRawTransactionByHash(hash!);
        yield* Chain.mine();
        yield* Chain.drop(hash!);
        yield* Eth.sendRawTransaction(raw!);
        yield* Chain.mine();
      });

      it.effect("delegates again: after a revoke that is not mined, its calls run", () =>
        Effect.gen(function* () {
          const kit = yield* chain;
          yield* Tx.send(pay, { batch: "atomic" });
          const before = yield* paid;
          yield* Chain.automine(false);
          yield* Tx.submit({ to: Address.zero }).pipe(Tx.delegate(Address.zero));
          const batch = yield* submitted(Tx.submit(stepOf(pay)));
          const [sent] = yield* found(batch);
          assert.deepStrictEqual(
            sent!.authorizationList!.map(({ address, nonce }) => [address, nonce]),
            [[simple7702.address, BigInt(sent!.nonce + 1)]],
          );
          yield* mineBehind(batch);
          yield* Tx.wait(batch);
          // a call to an account without code would have succeeded too, and paid nobody
          assert.strictEqual((yield* paid) - before, 3n);
          assert.strictEqual(yield* delegateOf(kit.alice), simple7702.address);
          yield* Chain.automine(true);
          // all of it is mined: the next one is an ordinary transaction
          const next = yield* submitted(Tx.submit(stepOf(pay)));
          assert.strictEqual((yield* found(next))[0]!.type, "eip1559");
        }).pipe(Effect.provide(Batching), quickly),
      );

      it.effect("after a revoke that was cut, and that the node has", () =>
        Effect.gen(function* () {
          const arrived = yield* Deferred.make<void>();
          let isSilent = false;
          yield* Effect.gen(function* () {
            const kit = yield* chain;
            yield* Tx.send(pay, { batch: "atomic" });
            const before = yield* paid;
            yield* Chain.automine(false);
            isSilent = true;
            const revoking = yield* Tx.submit({ to: Address.zero }).pipe(
              Tx.delegate(Address.zero),
              Effect.forkChild,
            );
            yield* Deferred.await(arrived);
            yield* Fiber.interrupt(revoking);
            isSilent = false;
            const batch = yield* submitted(Tx.submit(stepOf(pay)));
            yield* mineBehind(batch);
            yield* Tx.wait(batch);
            assert.strictEqual((yield* paid) - before, 3n);
            assert.strictEqual(yield* delegateOf(kit.alice), simple7702.address);
          }).pipe(
            // one transport for all of it: the node has the revoke, and its answer does not come
            Effect.updateService(Transport.Transport, (inner) =>
              Transport.Transport.of({
                request: (method, params) => {
                  const answer = inner.request(method, params);
                  if (!isSilent || method !== "eth_sendRawTransaction") return answer;
                  const heard = Effect.andThen(answer, Deferred.succeed(arrived, undefined));
                  return Effect.andThen(heard, Effect.never);
                },
              }),
            ),
          );
        }).pipe(Effect.provide(Batching), quickly),
      );

      it.effect("and behind the first batch", () =>
        Effect.gen(function* () {
          yield* deployed;
          const before = yield* paid;
          yield* Chain.automine(false);
          const first = yield* submitted(Tx.submit(stepOf(pay)));
          const second = yield* submitted(Tx.submit(stepOf(pay)));
          const sent = yield* Effect.forEach([first, second], found);
          assert.deepStrictEqual(
            sent.flat().map((transaction) => transaction!.type),
            ["eip7702", "eip7702"],
          );
          yield* mineBehind(second);
          yield* Tx.wait(second);
          assert.strictEqual((yield* paid) - before, 6n);
        }).pipe(Effect.provide(Batching), quickly),
      );
    },
    options,
  );
}

hurriedAnvil("a contract that would ignore the batch", (it) => {
  const pay = [
    { to: carol.address, value: 1n },
    { to: carol.address, value: 2n },
  ];
  const submit = Tx.submit(stepOf(pay));
  /** A signer that batches through a contract as one of ERC-7821. */
  const through = (address: Address.Address) =>
    Alice.pipe(Delegation.batching(Delegation.erc7821(address)));

  it.effect("is not delegated to, nor sent one: it has to say that it runs it", () =>
    Effect.gen(function* () {
      yield* deployed;
      for (const code of ["0x", Delegation.toCode(simple7702.address)] as const) {
        // whether the account runs its code already or not
        yield* Anvil.setCode(alice.address, code);
        const counter = Counting.make();
        const error = yield* Effect.flip(submit).pipe(
          Effect.provide(through(simple7702.address)),
          counter.provide,
        );
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Atomic");
        assert.include(error.message, "execute(bytes32,bytes)");
        assert.include(error.message, "supportsExecutionMode(bytes32)");
        assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);
      }
      yield* Anvil.setCode(alice.address, "0x");
      // it has no such function and reverts, it is not there, or its answer is no
      for (const code of ["0x5f5ffd", "0x", "0x5f5f5260205ff3"] as const) {
        yield* Anvil.setCode(bob.address, code);
        const error = yield* Effect.flip(submit).pipe(Effect.provide(through(bob.address)));
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Atomic", code);
      }
      // asked for one transaction or none, it is none. Otherwise each call goes alone
      const none = Tx.send(pay, { batch: "atomic" });
      const [refused, receipts] = yield* Effect.all([Effect.flip(none), Tx.send(pay)]).pipe(
        Effect.provide(through(simple7702.address)),
      );
      assert.strictEqual(refused._tag, "TxUnsupported");
      assert.strictEqual(receipts.length, 2);
      assert.strictEqual(yield* delegateOf(alice.address), undefined);
    }).pipe(quickly),
  );

  it.effect.each([
    ["that says so itself", Basic],
    ["of any other kind", Delegation.simple7702],
  ] as const)("is asked again when a node does not have it yet: one %s", ([, delegate]) =>
    Effect.gen(function* () {
      yield* deployed;
      let isLate = true;
      const receipts = yield* Tx.send(pay).pipe(
        Effect.provide(Alice.pipe(Delegation.batching(delegate))),
        Effect.updateService(Transport.Transport, (inner) =>
          Transport.Transport.of({
            request: (method, params) => {
              const [first] = params as ReadonlyArray<string | { readonly to: string }>;
              const to = typeof first === "object" ? first.to : first;
              if (!isLate || !/^eth_(call|getCode)$/.test(method)) {
                return inner.request(method, params);
              }
              if (to?.toLowerCase() !== delegate.address) return inner.request(method, params);
              isLate = false;
              return Effect.succeed("0x");
            },
          }),
        ),
      );
      assert.strictEqual(receipts.length, 1);
      assert.strictEqual(yield* delegateOf(alice.address), delegate.address);
    }).pipe(quickly),
  );

  it.effect("is asked once on a chain, whatever the account runs", () =>
    Effect.gen(function* () {
      yield* deployed;
      const counter = Counting.make();
      yield* Effect.gen(function* () {
        for (let sends = 0; sends < 3; sends++) yield* Tx.send(pay, { batch: "atomic" });
      }).pipe(Effect.provide(through(basic.address)), counter.provide);
      const question = `0xd03c791401${"00".repeat(31)}`;
      const questions = paramsOf(counter.requests, "eth_call").filter(
        ([request]) => (request as { readonly data: string }).data === question,
      );
      assert.lengthOf(questions, 1);
      assert.deepInclude(questions[0]![0], { to: Address.checksum(basic.address) });
    }).pipe(quickly),
  );

  it.effect("nor an account that delegates itself: its code is no contract", () =>
    Effect.gen(function* () {
      yield* deployed;
      yield* Anvil.setCode(bob.address, Delegation.toCode(simple7702.address));
      const { encode } = Delegation.simple7702;
      const error = yield* Effect.flip(submit).pipe(
        Effect.provide(Alice.pipe(Delegation.batching({ address: bob.address, encode }))),
      );
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Atomic");
      assert.include(error.message, `There is no contract at ${bob.address}`);
    }).pipe(quickly),
  );
});

hurriedAnvil("what a batch says of the key", (it) => {
  it.effect("nothing, in what it gives and in its failures", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      const secret = keyOf(alice);
      const pending = yield* Tx.submit(deposit(kit, 10n));
      const error = yield* Effect.flip(Tx.send(deposit(kit, CAP + 1n)));
      const authorization = yield* Signer.signAuthorization(simple7702.address);
      const said = JSON.stringify([pending, error, authorization], (_, value: unknown) =>
        typeof value === "bigint" ? value.toString() : value,
      );
      assert.notInclude(said, Redacted.value(secret).slice(2));
      assert.isTrue(said.length > 500);
    }).pipe(Effect.provide(Batching), quickly),
  );
});
