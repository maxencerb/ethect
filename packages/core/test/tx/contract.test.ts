import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Result, Schema } from "effect";
import { TestClock } from "effect/testing";
import {
  Address,
  type Call,
  Delegation,
  Err,
  type Hex,
  RpcError,
  Signer,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { mark, register } from "../../src/internal/chain.ts";
import * as MockChain from "../harness/mockChain.ts";
import { Probe, Token, Vault } from "../contract/definitions.ts";
import { chain } from "../harness/chains.ts";
import { scripted } from "./kit.ts";

// A function of a contract that is not there succeeds, does nothing, and keeps the ether. The
// code of the first contract of each signature is looked at before a signer is asked for it.

const at = (byte: string) => `0x${byte.repeat(20)}` as Address.Address;
const [TOKEN, VAULT, bob] = [at("70"), at("7a"), at("b0")];
const transfer = { to: TOKEN, data: Token.transfer(bob, 2n) };
const deposit = { to: VAULT, data: Vault.deposit(5n, bob) };

const paying = (to: Address.Address) => ({ to, data: Probe.pay(), value: 1n });

type Code = Effect.Effect<Hex.Hex, Transport.Error>;

/** A node, or a wallet, with code at `contracts`: what it was asked, and what a test changes. */
const node = (...contracts: ReadonlyArray<Address.Address>) => {
  const state = {
    id: 1,
    contracts: new Set(contracts),
    /** The accounts of a key that run a contract (EIP-7702), for as long as their owner likes. */
    delegating: new Set<Address.Address>(),
    /** The contract they run. */
    delegate: TOKEN,
    asked: [] as Array<string>,
    /** What the next questions for a code are answered, before whether there is a contract. */
    next: [] as Array<Code>,
  };
  const mined = { blockHash: `0x${"bb".repeat(32)}`, blockNumber: "0x5" };
  const service = Transport.Transport.of({
    request: (method, params) =>
      Effect.suspend((): Effect.Effect<unknown, Transport.Error> => {
        // an address is asked for in its EIP-55 form
        const [first, second] = (params as ReadonlyArray<string>).map((param) =>
          String(param).toLowerCase(),
        );
        state.asked.push(method === "eth_getCode" ? `${method} ${first} ${second}` : method);
        switch (method) {
          case "eth_chainId":
            return Effect.succeed(`0x${state.id.toString(16)}`);
          case "eth_getCode":
            return (
              state.next.shift() ??
              Effect.succeed(
                state.delegating.has(first as never)
                  ? Delegation.toCode(state.delegate)
                  : state.contracts.has(first as never)
                    ? "0xfe"
                    : "0x",
              )
            );
          case "eth_getTransactionReceipt":
            return Effect.succeed({
              transactionHash: first,
              transactionIndex: "0x0",
              ...mined,
              from: bob,
              to: TOKEN,
              cumulativeGasUsed: "0x5208",
              gasUsed: "0x5208",
              logs: [],
              logsBloom: "0x",
              status: "0x1",
            });
          case "eth_getBlockByNumber":
            return Effect.succeed(MockChain.blockOf(mined));
          default:
            return Effect.die(new Error(`The node was asked ${method}`));
        }
      }),
  });
  return {
    state,
    service,
    codes: () => state.asked.filter((asked) => asked.startsWith("eth_getCode")),
    chains: () => state.asked.filter((asked) => asked === "eth_chainId"),
    provide: Effect.provideService(Transport.Transport, service),
  };
};

/** A signer that takes everything, one call at a time unless `atomic` says otherwise. */
const signing = (atomic: Signer.Capabilities["atomic"] = "unsupported") => {
  let sent = 0;
  return scripted({
    capabilities: () => Effect.succeed({ atomic, unattended: false, all: {} }),
    delegates: () => Effect.succeed(true),
    submit: ({ from, chainId }) =>
      Effect.sync(() => ({
        _tag: "Transactions",
        hashes: [`0x${String(++sent).padStart(64, "0")}` as never],
        from,
        chainId,
      })),
  });
};

/** What comes of it, `wait` later: a refusal is only sure after a second. */
const later = <A, E, R>(effect: Effect.Effect<A, E, R>, wait: `${number} millis` = "1000 millis") =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(Effect.result(effect));
    yield* TestClock.adjust(wait);
    return yield* Fiber.join(fiber);
  });

const refused = <E>(result: Result.Result<unknown, E>) => {
  assert(Result.isFailure(result), "it was sent");
  const { failure } = result;
  assert.instanceOf(failure, Tx.NoContract);
  return failure as unknown as Tx.NoContract;
};

/** A step that `Tx.plan` did not give: written by hand, or read from storage. */
const step = (...calls: ReadonlyArray<Call.Call<any, any, any>>): Tx.Step<any, any> => ({
  _tag: "Calls",
  calls,
  atomic: true,
  from: bob,
  chainId: 1,
});

/** The account of every signer here. */
const { account } = signing();

/** Everything that looks at a call. */
type Verb = (
  call: Call.Call<any, any, any>,
) => Effect.Effect<void, unknown, Transport.Transport | Signer.Sender>;
const verbs: ReadonlyArray<readonly [string, Verb]> = [
  ["Tx.plan", (call) => Effect.asVoid(Tx.plan(call))],
  ["Tx.submit", (call) => Effect.asVoid(Tx.submit(call))],
  ["Tx.submit of a step", (call) => Effect.asVoid(Tx.submit({ ...step(call), from: account }))],
  ["Tx.send", (call) => Effect.asVoid(Tx.send(call))],
];

describe("a call where there is no contract", () => {
  it.effect.each(verbs)("%s fails, and the signer is not asked", ([, verb]) =>
    Effect.gen(function* () {
      const [signer, empty] = [signing(), node()];
      register(empty.service, chain(1, { name: "Ethereum" }));
      const failure = refused(yield* later(verb(transfer)).pipe(signer.provide, empty.provide));
      assert.deepStrictEqual(
        [failure._tag, failure.to, failure.chainId],
        ["TxNoContract", TOKEN, 1],
      );
      assert.strictEqual(
        failure.message,
        `There is no contract at ${TOKEN} on chain 1 (Ethereum), so the call was not sent. Check the address and the chain of the transport. If it was just deployed, the node may not have it yet.`,
      );
      assert.deepStrictEqual(signer.asked.submits, []);
      // the chain it was given for is known: it is asked for once, to be sure
      const code = `eth_getCode ${TOKEN} pending`;
      assert.deepStrictEqual(empty.state.asked, [code, "eth_chainId", code, code]);
    }),
  );

  it.effect("says what became of the ether, when the call has some, and of which chain", () =>
    Effect.gen(function* () {
      const [signer, empty] = [signing(), node()];
      for (const [value, kept] of [
        [1n, true],
        [0n, false],
      ] as const) {
        const { message } = refused(
          yield* later(Tx.submit(value === 0n ? transfer : { ...paying(TOKEN), value })).pipe(
            signer.provide,
            empty.provide,
          ),
        );
        assert.include(message, `at ${TOKEN} on chain 1, so the call was not sent.`);
        assert.strictEqual(message.includes("would have kept the ether"), kept);
      }
    }),
  );

  it.effect("crosses a boundary as its tag and its fields, alone and as a cause", () =>
    Effect.sync(() => {
      const error = new Tx.NoContract({ to: TOKEN, chainId: 1, message: "none" });
      const schema = Err.schema(Tx.NoContract);
      const written = Schema.encodeSync(schema)(error);
      assert.strictEqual(written._tag, "TxNoContract");
      // EIP-55, as every address on the wire
      assert.propertyVal(written, "to", Address.checksum(TOKEN));
      const read = Schema.decodeSync(schema)(JSON.parse(JSON.stringify(written)));
      assert.instanceOf(read, Tx.NoContract);
      assert.deepStrictEqual([read.to, read.chainId, read.message], [TOKEN, 1, "none"]);
      const wrong = Schema.decodeUnknownResult(schema)({ ...written, to: "0x12" });
      assert.isTrue(Result.isFailure(wrong), "it read an address that is none");

      const sent = { _tag: "Transactions", hashes: [], from: bob, chainId: 1 } as const;
      const partial = Err.schema(Tx.Partial);
      const back = Schema.decodeSync(partial)(
        Schema.encodeSync(partial)(
          new Tx.Partial({ sent, receipts: [], failedAt: 1, cause: error }),
        ),
      );
      assert.instanceOf(back.cause, Tx.NoContract);
    }),
  );
});

describe("which calls are looked at", () => {
  it.effect("raw bytes, ether, a deployment and the addresses of the chain itself are not", () =>
    Effect.gen(function* () {
      const [signer, empty] = [signing(), node()];
      // staking on Monad, which has no code
      const staking = `0x${"0".repeat(36)}1000` as Address.Address;
      const highest = `0x${"0".repeat(32)}ffffffff` as Address.Address;
      for (const call of [
        { to: bob, data: "0x68656c6c6f" },
        { to: at("0b"), value: 1n },
        { data: "0x6000" },
        { to: Address.zero, value: 1n },
        { to: staking, data: Token.transfer(bob, 1n) },
        { to: highest, data: Token.transfer(bob, 1n) },
      ] as ReadonlyArray<Call.Call>) {
        yield* Tx.submit(call).pipe(signer.provide, empty.provide);
      }
      assert.lengthOf(signer.asked.submits, 6);
      assert.deepStrictEqual(empty.codes(), []);
      const next = `0x${"0".repeat(31)}100000000` as Address.Address;
      refused(
        yield* later(Tx.submit({ to: next, data: transfer.data })).pipe(
          signer.provide,
          empty.provide,
        ),
      );
    }),
  );

  it.effect("the zero address is refused, and the node is not asked", () =>
    Effect.gen(function* () {
      const [signer, empty] = [signing(), node()];
      const unset = { to: Address.zero, data: transfer.data };
      const plain = refused(
        yield* Effect.result(Tx.send(unset)).pipe(signer.provide, empty.provide),
      );
      assert.strictEqual(
        plain.message,
        "There is no contract at the zero address, so the call was not sent. Was the address of the contract set?",
      );
      const paid = refused(
        yield* Effect.result(Tx.submit(step(paying(Address.zero)))).pipe(
          signer.provide,
          empty.provide,
        ),
      );
      assert.include(paid.message, "would have kept the ether");
      assert.deepStrictEqual([paid.to, paid.chainId], [Address.zero, 1]);
      assert.deepStrictEqual(signer.asked.submits, []);
      assert.deepStrictEqual(empty.codes(), []);
    }),
  );

  it.effect("the first of a batch alone: the others may be made by those before", () =>
    Effect.gen(function* () {
      const [signer, half] = [signing("supported"), node(TOKEN)];
      yield* Tx.send([transfer, deposit]).pipe(signer.provide, half.provide);
      yield* Tx.submit([transfer, deposit]).pipe(signer.provide, half.provide);
      assert.lengthOf(signer.asked.submits, 2);
      assert.deepStrictEqual(half.codes(), [`eth_getCode ${TOKEN} pending`]);
      refused(yield* later(Tx.send([deposit, transfer])).pipe(signer.provide, half.provide));
    }),
  );

  it.effect("one by one, each when its turn comes: what was sent before is said", () =>
    Effect.gen(function* () {
      const [signer, half] = [signing(), node(TOKEN)];
      const result = yield* later(Tx.send([transfer, deposit])).pipe(signer.provide, half.provide);
      assert(Result.isFailure(result), "it was sent");
      const { failure } = result;
      assert.instanceOf(failure, Tx.Partial);
      assert.instanceOf(failure.cause, Tx.NoContract);
      assert.strictEqual(failure.cause.to, VAULT);
      const [first] = failure.sent.hashes;
      assert.deepStrictEqual(
        [failure.failedAt, failure.receipts.map((receipt) => receipt.transactionHash)],
        [1, [first]],
      );
      assert.lengthOf(signer.asked.submits, 1);
      // the second was looked at once the first was in a block, which may have made it
      const receipt = half.state.asked.indexOf("eth_getTransactionReceipt");
      assert.isAbove(half.state.asked.indexOf(`eth_getCode ${VAULT} pending`), receipt);
    }),
  );
});

describe("a call to the account that sends", () => {
  /** The key of the account: the signer that is scripted signs nothing. */
  const holding = Effect.provideService(Signer.Authorizer, {
    accounts: Effect.succeed([account]),
    signAuthorization: () => Effect.die(new Error("An authorization was asked for")),
  });
  const itself = { to: account, data: transfer.data };

  it.effect("is refused when it runs no contract: it would succeed and do nothing", () =>
    Effect.gen(function* () {
      const [signer, empty] = [signing(), node()];
      register(empty.service, chain(1, { name: "Ethereum" }));
      for (const [, verb] of verbs) {
        const failure = refused(yield* later(verb(itself)).pipe(signer.provide, empty.provide));
        assert.deepStrictEqual([failure.to, failure.chainId], [account, 1]);
        assert.strictEqual(
          failure.message,
          `${account} is the account that sends, and it runs no contract on chain 1 (Ethereum): the call would have succeeded and done nothing, so it was not sent. Tx.delegate(contract), piped after the send, gives the account a contract in the same transaction. It takes a signer with a key.`,
        );
      }
      assert.deepStrictEqual(signer.asked.submits, []);
    }),
  );

  it.effect("wherever it is in a step: the calls before it give the account no contract", () =>
    Effect.gen(function* () {
      const [signer, half] = [signing(), node(TOKEN)];
      const { to } = refused(
        yield* later(Tx.submit({ ...step(transfer, deposit, itself), from: account })).pipe(
          signer.provide,
          half.provide,
        ),
      );
      assert.strictEqual(to, account);
      assert.deepStrictEqual(signer.asked.submits, []);
      // another account is a contract like any other
      yield* Tx.submit(step(transfer, deposit, itself)).pipe(signer.provide, half.provide);
      assert.lengthOf(signer.asked.submits, 1);
    }),
  );

  it.effect("is asked for each time, as any account that delegates: its owner can stop", () =>
    Effect.gen(function* () {
      const other = { to: at("0b"), data: transfer.data };
      for (const call of [itself, other]) {
        const [signer, running] = [signing(), node(TOKEN)];
        const send = Tx.send(call).pipe(signer.provide, running.provide);
        running.state.delegating.add(call.to);
        yield* send;
        yield* send;
        const code = `eth_getCode ${call.to} pending`;
        // and once for the contract it runs
        assert.deepStrictEqual(running.codes(), [code, `eth_getCode ${TOKEN} pending`, code]);
        assert.lengthOf(signer.asked.submits, 2);
        running.state.delegating.delete(call.to);
        assert.strictEqual(refused(yield* later(send)).to, call.to);
        assert.lengthOf(signer.asked.submits, 2);
      }
    }),
  );

  it.effect("nothing more is asked of a contract, whatever the number of sends", () =>
    Effect.gen(function* () {
      const [signer, full] = [signing(), node(TOKEN)];
      yield* Tx.send(transfer).pipe(Effect.repeat({ times: 4 }), signer.provide, full.provide);
      assert.lengthOf(signer.asked.submits, 5);
      assert.deepStrictEqual(full.codes(), [`eth_getCode ${TOKEN} pending`]);
      // nor is the signer asked what the account can do
      assert.isEmpty(signer.asked.capabilities);
    }),
  );

  it.effect("behind ether or bytes to itself: neither says that the account runs something", () =>
    Effect.gen(function* () {
      const [signer, empty] = [signing(), node()];
      for (const first of [
        { to: account, value: 1n },
        { to: account, data: "0x676d" },
      ] as const) {
        const send = Tx.send([first, itself]).pipe(signer.provide, empty.provide);
        assert.strictEqual(refused(yield* later(send)).to, account);
      }
      assert.deepStrictEqual(signer.asked.submits, []);
    }),
  );

  it.effect("is sent when the send gives the account its contract", () =>
    Effect.gen(function* () {
      const empty = node(TOKEN);
      const authorizationList = [
        { chainId: 1n, address: TOKEN, nonce: 0n, yParity: 0, r: "0x1", s: "0x2" },
      ] as const;
      const sends = [
        [signing(), Tx.send(itself).pipe(Tx.delegate(TOKEN), holding)],
        [signing(), Tx.send(itself, { fields: { authorizationList } })],
        // a batching key, frames, a smart account or a Safe that is not deployed yet
        [signing("supported"), Tx.send(itself)],
      ] as const;
      for (const [signer, send] of sends) {
        yield* send.pipe(signer.provide, empty.provide);
        assert.lengthOf(signer.asked.submits, 1);
      }
      const planned = Tx.plan(itself).pipe(Tx.delegate(TOKEN), holding);
      assert.lengthOf(yield* planned.pipe(signing().provide, empty.provide), 1);
      // the account is not asked about: the contract it takes is
      assert.deepStrictEqual(empty.codes(), [`eth_getCode ${TOKEN} pending`]);
    }),
  );

  it.effect('of a wallet that is "ready" is sent among others, and refused alone', () =>
    Effect.gen(function* () {
      const [signer, empty] = [signing("ready"), node()];
      yield* Tx.submit({ ...step(itself, deposit), from: account }).pipe(
        signer.provide,
        empty.provide,
      );
      assert.lengthOf(signer.asked.submits, 1);
      refused(yield* later(Tx.submit(itself)).pipe(signer.provide, empty.provide));
      assert.lengthOf(signer.asked.submits, 1);
    }),
  );

  it.effect("is sent when it is raw bytes, a note to oneself, and nothing is asked", () =>
    Effect.gen(function* () {
      const [signer, empty] = [signing(), node()];
      yield* Tx.send({ to: account, data: "0x68656c6c6f" }).pipe(signer.provide, empty.provide);
      assert.lengthOf(signer.asked.submits, 1);
      assert.deepStrictEqual(empty.codes(), []);
    }),
  );

  it.effect("is sent when the signer does not say what the account can do", () =>
    Effect.gen(function* () {
      const taking = signing();
      const silent = (capabilities: Signer.Sender["Service"]["capabilities"]) =>
        scripted({ capabilities, submit: taking.service.submit });
      const failing = silent(() =>
        Effect.fail(
          new Signer.Error({ reason: { _tag: "Disconnected" }, message: "The wallet is gone" }),
        ),
      );
      const empty = node();
      yield* Tx.submit(itself).pipe(failing.provide, empty.provide);
      const hanging = silent(() => Effect.never);
      const sent = yield* later(Tx.submit(itself), "2000 millis").pipe(
        hanging.provide,
        empty.provide,
      );
      assert(Result.isSuccess(sent), "it was refused");
      assert.lengthOf(taking.asked.submits, 2);
      assert.deepStrictEqual(empty.codes(), []);
    }),
  );
});

describe("a list that is split once something was sent", () => {
  /** The signer of a wallet that takes no batch. Asked for one, `asked` runs first. */
  const refusing = (asked: Effect.Effect<void> = Effect.void) => {
    const signer = signing("supported");
    const { provide } = scripted({
      capabilities: () => Effect.succeed({ atomic: "supported", unattended: false, all: {} }),
      submit: (request) =>
        request.calls.length > 1
          ? Effect.andThen(
              asked,
              Effect.fail(
                new Tx.Unsupported({ reason: { _tag: "UpgradeRejected" }, message: "No" }),
              ),
            )
          : signer.service.submit(request),
    });
    return { asked: signer.asked, account: signer.account, provide };
  };
  const deployment = { data: "0x6000" } as const;
  const carried: Tx.Fields = {
    authorizationList: [{ chainId: 1n, address: TOKEN, nonce: 0n, yParity: 0, r: "0x1", s: "0x2" }],
  };

  it.effect("each call has its own fields: one that brings its contract is not looked at", () =>
    Effect.gen(function* () {
      const [signer, empty] = [refusing(), node()];
      const sent = yield* later(
        Tx.send([deployment, transfer, { to: bob, value: 1n }], { fields: [{}, carried, {}] }),
      ).pipe(signer.provide, empty.provide);
      assert(Result.isSuccess(sent), "it was refused");
      assert.lengthOf(sent.success, 3);
      assert.deepStrictEqual(
        signer.asked.submits.map(({ fields }) => fields),
        [[{}], [carried], [{}]],
      );
      assert.isEmpty(empty.codes().filter((asked) => asked.includes(TOKEN)));
    }),
  );

  it.effect("a contract that is not there: what was sent is said, and counted from the first", () =>
    Effect.gen(function* () {
      const [signer, half] = [refusing(), node(TOKEN)];
      const result = yield* later(Tx.send([deployment, transfer, deposit])).pipe(
        signer.provide,
        half.provide,
      );
      assert(Result.isFailure(result), "it was sent");
      const { failure } = result;
      assert.instanceOf(failure, Tx.Partial);
      assert.instanceOf(failure.cause, Tx.NoContract);
      assert.deepStrictEqual(
        [failure.failedAt, failure.sent.hashes.length, failure.receipts.length],
        [2, 2, 2],
      );
    }),
  );

  it.effect("a wallet that moved while it was asked: the calls stay on the chain of the plan", () =>
    Effect.gen(function* () {
      const wallet = node(TOKEN, VAULT);
      mark(wallet.service);
      const signer = refusing(
        Effect.sync(() => {
          wallet.state.id = 10;
        }),
      );
      const sent = yield* later(Tx.send([transfer, deposit])).pipe(signer.provide, wallet.provide);
      assert(Result.isSuccess(sent), "it was refused");
      assert.deepStrictEqual(
        signer.asked.submits.map(({ chainId, from }) => [chainId, from]),
        [
          [1, signer.account],
          [1, signer.account],
        ],
      );
    }),
  );

  it.effect("the first contract is looked at once, even when the node did not say", () =>
    Effect.gen(function* () {
      const [signer, silent] = [refusing(), node(TOKEN, VAULT)];
      silent.state.next.push(Effect.never);
      yield* later(Tx.send([transfer, deposit]), "2000 millis").pipe(
        signer.provide,
        silent.provide,
      );
      assert.deepStrictEqual(silent.codes(), [
        `eth_getCode ${TOKEN} pending`,
        `eth_getCode ${VAULT} pending`,
      ]);
    }),
  );
});

describe("before a click", () => {
  it.effect("a step that was planned asks nothing when it is submitted, whatever was found", () =>
    Effect.gen(function* () {
      const failing = Effect.fail(
        new TransportError.TransportError({ reason: { _tag: "Unreachable" }, message: "down" }),
      );
      const answers: ReadonlyArray<ReadonlyArray<Code>> = [[], [failing], [Effect.never]];
      for (const next of answers) {
        const [signer, chain] = [signing(), node(TOKEN)];
        chain.state.next.push(...next);
        const planned = yield* later(Tx.plan([transfer, deposit]), "2000 millis").pipe(
          signer.provide,
          chain.provide,
        );
        assert(Result.isSuccess(planned));
        const [first, second] = planned.success;
        const before = chain.state.asked.length;
        yield* Tx.submit(first!).pipe(signer.provide, chain.provide);
        assert.lengthOf(chain.state.asked, before);
        // the second was not looked at: the first may have made its contract
        refused(yield* later(Tx.submit(second!)).pipe(signer.provide, chain.provide));
        assert.lengthOf(signer.asked.submits, 1);
      }
    }),
  );

  it.effect("the plan asks for the code beside what it asks the signer", () =>
    Effect.gen(function* () {
      const both = [transfer, deposit] as const;
      const verbs = [
        Effect.asVoid(Tx.plan(both)),
        Effect.asVoid(Tx.send(both)),
        Effect.asVoid(Tx.submit(both)),
      ];
      for (const verb of verbs) {
        const chain = node(TOKEN);
        // each answers once both are asked: one after the other, neither would
        const [code, capabilities] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
        chain.state.next.push(
          Deferred.succeed(code, undefined).pipe(
            Effect.andThen(Deferred.await(capabilities)),
            Effect.as("0x" as const),
          ),
        );
        chain.state.contracts.clear();
        const signer = scripted({
          capabilities: () =>
            Deferred.succeed(capabilities, undefined).pipe(
              Effect.andThen(Deferred.await(code)),
              Effect.as({ atomic: "supported" as const, unattended: false, all: {} }),
            ),
        });
        refused(yield* later(verb).pipe(signer.provide, chain.provide));
      }
    }),
  );
});

describe("an account that delegates to an address with no contract", () => {
  const owner = at("0b");

  it.effect("runs nothing: the call is refused, and the message names the one missing", () =>
    Effect.gen(function* () {
      const itself = { to: account, data: transfer.data };
      for (const call of [{ to: owner, data: Probe.pay(), value: 1n }, itself]) {
        const [signer, broken] = [signing(), node()];
        register(broken.service, chain(1, { name: "Ethereum" }));
        broken.state.delegating.add(call.to);
        const failure = refused(yield* later(Tx.send(call)).pipe(signer.provide, broken.provide));
        assert.deepStrictEqual([failure.to, failure.chainId], [TOKEN, 1]);
        const rest =
          call === itself
            ? "Tx.delegate(contract), piped after the send, gives the account a contract in the same transaction. It takes a signer with a key."
            : "The address would have kept the ether.";
        assert.strictEqual(
          failure.message,
          `${call.to} is an account that delegates to ${TOKEN}, and there is no contract at ${TOKEN} on chain 1 (Ethereum): the call would have succeeded and done nothing, so it was not sent. ${rest}`,
        );
        assert.deepStrictEqual(signer.asked.submits, []);
        // the contract is deployed: the account runs it from then on
        broken.state.contracts.add(TOKEN);
        yield* Tx.send(call).pipe(signer.provide, broken.provide);
        assert.lengthOf(signer.asked.submits, 1);
      }
    }),
  );

  it.effect("or to another account that delegates: the chain follows one and no more", () =>
    Effect.gen(function* () {
      const [signer, chained] = [signing(), node(TOKEN)];
      chained.state.delegating.add(owner);
      chained.state.delegating.add(bob);
      chained.state.delegate = bob;
      const send = Tx.send({ ...transfer, to: owner }).pipe(signer.provide, chained.provide);
      assert.strictEqual(refused(yield* later(send)).to, bob);
      assert.deepStrictEqual(signer.asked.submits, []);
    }),
  );
});

describe("the contract that Tx.delegate names", () => {
  const holding = Effect.provideService(Signer.Authorizer, {
    accounts: Effect.succeed([account]),
    signAuthorization: () => Effect.die(new Error("An authorization was asked for")),
  });
  const pay = { to: bob, value: 1n };

  it.effect("is looked at whatever the call is, and by every verb", () =>
    Effect.gen(function* () {
      const [signer, empty] = [signing(), node(VAULT)];
      register(empty.service, chain(1, { name: "Ethereum" }));
      const itself = { to: account, data: transfer.data };
      for (const [, verb] of verbs) {
        for (const call of [pay, deposit, itself]) {
          const failure = refused(
            yield* later(verb(call).pipe(Tx.delegate(TOKEN), holding)).pipe(
              signer.provide,
              empty.provide,
            ),
          );
          assert.deepStrictEqual([failure.to, failure.chainId], [TOKEN, 1]);
          assert.strictEqual(
            failure.message,
            `There is no contract at ${TOKEN} on chain 1 (Ethereum): an account that delegates to it runs nothing, and loses the contract it runs now. Nothing was sent. Deploy the contract on this chain first, or check the address and the chain of the transport.`,
          );
        }
      }
      refused(
        yield* later(Delegation.set(TOKEN).pipe(holding)).pipe(signer.provide, empty.provide),
      );
      assert.deepStrictEqual(signer.asked.submits, []);
    }),
  );

  it.effect("of a step that was planned without it is looked at when it is submitted", () =>
    Effect.gen(function* () {
      const [signer, empty] = [signing(), node()];
      const [planned] = yield* Tx.plan(pay).pipe(signer.provide, empty.provide);
      const submit = Tx.submit(planned!).pipe(Tx.delegate(TOKEN), holding);
      refused(yield* later(submit).pipe(signer.provide, empty.provide));
      assert.deepStrictEqual(signer.asked.submits, []);
    }),
  );

  it.effect("is asked for once when it is there, and never for the zero address", () =>
    Effect.gen(function* () {
      const [signer, full] = [signing(), node(TOKEN)];
      const send = Tx.send([pay, pay, pay]).pipe(Tx.delegate(TOKEN), holding);
      yield* send.pipe(signer.provide, full.provide);
      yield* send.pipe(signer.provide, full.provide);
      yield* Delegation.revoke.pipe(holding, signer.provide, full.provide);
      assert.deepStrictEqual(full.codes(), [`eth_getCode ${TOKEN} pending`]);
      // nor for a send that has nothing to send
      const [unsigned, empty] = [signing(), node()];
      yield* Tx.send([]).pipe(Tx.delegate(TOKEN), holding, unsigned.provide, empty.provide);
      assert.deepStrictEqual(empty.codes(), []);
    }),
  );
});

describe("how often the node is asked", () => {
  it.effect("once for a contract that is there, and again while it is not", () =>
    Effect.gen(function* () {
      const [signer, chain] = [signing(), node()];
      const submit = Tx.submit(transfer).pipe(signer.provide, chain.provide);
      refused(yield* later(submit));
      refused(yield* later(submit));
      assert.lengthOf(chain.codes(), 6);
      chain.state.contracts.add(TOKEN);
      for (let index = 0; index < 3; index++) yield* submit;
      yield* Tx.send(transfer).pipe(signer.provide, chain.provide);
      yield* Tx.submit(step(transfer)).pipe(signer.provide, chain.provide);
      assert.lengthOf(chain.codes(), 7);
    }),
  );

  it.effect("a wallet given for no chain is asked for it once a send, and per chain", () =>
    Effect.gen(function* () {
      const [signer, wallet] = [signing(), node(TOKEN)];
      mark(wallet.service);
      const submit = Tx.submit(transfer).pipe(signer.provide, wallet.provide);
      yield* submit;
      yield* submit;
      assert.deepStrictEqual([wallet.codes().length, wallet.chains().length], [1, 2]);
      // a step says its chain
      yield* Tx.submit(step(transfer)).pipe(signer.provide, wallet.provide);
      assert.deepStrictEqual([wallet.codes().length, wallet.chains().length], [1, 2]);
      // its user moves it to a chain that does not have the token, then back
      wallet.state.id = 10;
      wallet.state.contracts.clear();
      assert.strictEqual(refused(yield* later(submit)).chainId, 10);
      wallet.state.id = 1;
      const before = wallet.codes().length;
      yield* submit;
      assert.lengthOf(wallet.codes(), before);
    }),
  );

  it.effect("a transport that is no wallet is asked for its chain once", () =>
    Effect.gen(function* () {
      const [signer, chain] = [signing(), node(TOKEN)];
      for (let index = 0; index < 3; index++) {
        yield* Tx.submit(transfer).pipe(signer.provide, chain.provide);
      }
      assert.deepStrictEqual(chain.state.asked, ["eth_chainId", `eth_getCode ${TOKEN} pending`]);
    }),
  );
});

describe("a call is refused only when it is sure", () => {
  it.effect("a node that is behind, once or twice, has the contract half a second later", () =>
    Effect.gen(function* () {
      for (const [behind, wait] of [
        [1, "500 millis"],
        [2, "1000 millis"],
      ] as const) {
        const [signer, chain] = [signing(), node(TOKEN)];
        chain.state.next.push(
          ...Array.from({ length: behind }, () => Effect.succeed("0x" as const)),
        );
        const submit = Tx.submit(transfer).pipe(signer.provide, chain.provide);
        const sent = yield* later(submit, wait);
        assert.isTrue(Result.isSuccess(sent));
        assert.lengthOf(chain.codes(), behind + 1);
        // and it is known from then on
        yield* submit;
        assert.lengthOf(chain.codes(), behind + 1);
      }
    }),
  );

  it.effect("a transport on another chain than the send says nothing about its contract", () =>
    Effect.gen(function* () {
      const [signer, wallet] = [signing(), node()];
      // the transport of chain 1 is a wallet, which its user moved to chain 10
      register(wallet.service, chain(1, { name: "Ethereum" }));
      wallet.state.id = 10;
      const submit = Tx.submit(transfer).pipe(signer.provide, wallet.provide);
      assert.isTrue(Result.isSuccess(yield* later(submit)));
      assert.lengthOf(signer.asked.submits, 1);
      // nothing was learnt of chain 1
      wallet.state.id = 1;
      refused(yield* later(submit));
    }),
  );

  it.effect("a wallet that moved between two signatures", () =>
    Effect.gen(function* () {
      const [signer, wallet] = [signing(), node(TOKEN)];
      mark(wallet.service);
      const [first, second] = yield* Tx.plan([transfer, deposit]).pipe(
        signer.provide,
        wallet.provide,
      );
      yield* Tx.submit(first!).pipe(signer.provide, wallet.provide);
      wallet.state.id = 10;
      const sent = yield* later(Tx.submit(second!)).pipe(signer.provide, wallet.provide);
      assert.isTrue(Result.isSuccess(sent));
    }),
  );

  const failures: ReadonlyArray<readonly [string, Transport.Error]> = [
    ["refuses", new RpcError.RpcError({ code: -32601, message: "no such method" } as never)],
    [
      "is not reached",
      new TransportError.TransportError({ reason: { _tag: "Unreachable" }, message: "down" }),
    ],
  ];
  it.effect.each(failures)("a node that %s, at once or when it is asked again", ([, failure]) =>
    Effect.gen(function* () {
      const [signer, down] = [signing(), node()];
      const send = Tx.send(transfer).pipe(signer.provide, down.provide);
      down.state.next.push(Effect.fail(failure));
      yield* send;
      assert.lengthOf(down.codes(), 1);
      down.state.next.push(Effect.succeed("0x"), Effect.fail(failure));
      assert.isTrue(Result.isSuccess(yield* later(send)));
      assert.lengthOf(signer.asked.submits, 2);
      // nothing was learnt: the next one asks again
      refused(yield* later(send));
    }),
  );

  it.effect("a node that loses an answer holds one send for two seconds, and no other", () =>
    Effect.gen(function* () {
      const [signer, silent] = [signing(), node(TOKEN)];
      const submit = Tx.submit(transfer).pipe(signer.provide, silent.provide);
      silent.state.next.push(Effect.never);
      const sending = yield* Effect.forkChild(submit);
      yield* TestClock.adjust("1999 millis");
      assert.lengthOf(signer.asked.submits, 0);
      yield* TestClock.adjust("1 millis");
      yield* Fiber.join(sending);
      assert.lengthOf(signer.asked.submits, 1);
      yield* submit;
      yield* submit;
      assert.lengthOf(silent.codes(), 2);
      assert.lengthOf(signer.asked.submits, 3);
    }),
  );

  it.effect("the two seconds are for all that is asked", () =>
    Effect.gen(function* () {
      const [signer, slow] = [signing(), node()];
      const answer = Effect.delay(Effect.succeed("0x" as const), "600 millis");
      slow.state.next.push(answer, answer, answer);
      const sent = yield* later(Tx.submit(transfer), "2000 millis").pipe(
        signer.provide,
        slow.provide,
      );
      assert.isTrue(Result.isSuccess(sent));
    }),
  );
});
