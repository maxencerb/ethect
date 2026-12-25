import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { getContractAddress } from "viem";
import * as Secp256k1 from "../../../src/crypto/Secp256k1.ts";
import * as Signature from "../../../src/crypto/Signature.ts";
import { Address, Call, Fn, Hex, Revert, RpcError, Transport, Tx } from "../../../src/index.ts";
import { runtime } from "../../../src/internal/bytecode/Executor.ts";
import { Anvil, Eth } from "../../../src/rpc.ts";
import { AnvilNode } from "../../../src/testing.ts";
import { pack } from "../../../src/tx/simulate/pack.ts";
import { Closed, Failed, Probe, Token, Vault, Window } from "../../contract/definitions.ts";
import { fieldsOf } from "../../contract/logs.ts";
import { ok } from "../../crypto/keys.ts";
import * as CompiledPool from "../../fixtures/contracts/Pool.ts";
import * as CompiledProbe from "../../fixtures/contracts/Probe.ts";
import * as CompiledTeller from "../../fixtures/contracts/Teller.ts";
import * as CompiledToken from "../../fixtures/contracts/Token.ts";
import * as CompiledVault from "../../fixtures/contracts/Vault.ts";
import * as CompiledWindow from "../../fixtures/contracts/Window.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Counting from "../../harness/counting.ts";
import { deploy } from "../../harness/deploy.ts";
import * as Refusing from "../../harness/refusing.ts";
import {
  alice,
  aliceKey,
  bob,
  bobKey,
  holding,
  made,
  placed,
  Pool,
  send,
  Teller,
  word,
} from "./kit.ts";
import { alone } from "../../harness/transports.ts";

/** Each way of running several calls, and the one the library picks. */
const ways: ReadonlyArray<Pick<Tx.SimulateOptions, "method">> = [
  {},
  { method: "override" },
  { method: "simulateV1" },
];

/** The methods a program called, in order. */
const methodsOf = (counting: ReturnType<typeof Counting.make>) =>
  counting.requests.map(({ method }) => method);

anvil("Tx.simulate", (it) => {
  it.effect("runs one call as a plain eth_call from the sender", () =>
    Effect.gen(function* () {
      const address = yield* deploy(CompiledProbe);
      const counting = Counting.make();
      const simulation = yield* Tx.simulate(
        { to: address, data: Probe.pay(), value: 5n },
        { from: bob },
      ).pipe(counting.provide);
      assert.deepStrictEqual(simulation, { results: [5n], gas: undefined });
      const data = yield* Fn.encode(Probe.pay());
      const [sender, to] = [bob, address].map(Address.checksum);
      assert.deepStrictEqual(counting.requests, [
        { method: "eth_call", params: [{ from: sender, to, data, value: "0x5" }, "latest"] },
      ]);
      const [who] = (yield* Tx.simulate([{ to: address, data: Probe.who() }], { from: bob }))
        .results;
      assert.deepStrictEqual(who, { sender: bob, origin: bob });
    }),
  );

  it.effect("runs several calls as the sender, each seeing the ones before it", () =>
    Effect.gen(function* () {
      const address = yield* deploy(CompiledProbe);
      const calls = [
        { to: address, data: Probe.who() },
        { to: address, data: Probe.set(7n) },
        { to: address, data: Probe.set(9n) },
        { to: address, data: Probe.value() },
        { to: address, data: Probe.pay(), value: 5n },
      ] as const;
      const block = yield* Eth.blockNumber();
      for (const way of ways) {
        const { results } = yield* Tx.simulate(calls, { from: bob, ...way });
        assert.deepStrictEqual(results, [{ sender: bob, origin: bob }, 0n, 7n, 9n, 5n], way.method);
      }
      // nothing was written to the chain
      assert.strictEqual(yield* Probe(address).value(), 0n);
      assert.strictEqual(yield* Eth.getBalance(address, "latest"), 0n);
      assert.strictEqual(yield* Eth.blockNumber(), block);
    }),
  );

  it.effect("gives raw data the bytes it returned, and ether alone none", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(CompiledProbe);
      const pay = yield* Fn.encode(Probe.pay());
      const calls = [
        { to: probe, data: Probe.pay(), value: 5n },
        // the same call as bytes: what it returned is not decoded
        { to: probe, data: pay, value: 5n },
        { to: bob, value: 1n },
      ] as const;
      for (const way of ways) {
        const { results } = yield* Tx.simulate(calls, { from: alice, ...way });
        assert.deepStrictEqual(results, [5n, `0x${word(5n)}`, "0x"], way.method);
      }
    }),
  );

  it.effect("is one eth_call for several calls of an account, the executor as its code", () =>
    Effect.gen(function* () {
      const address = yield* deploy(CompiledProbe);
      const calls = [
        { to: address, data: Probe.set(7n) },
        { to: address, data: Probe.pay(), value: 5n },
      ] as const;
      const counting = Counting.make();
      const { gas } = yield* Tx.simulate(calls, { from: bob }).pipe(counting.provide);
      assert.isUndefined(gas);
      const [set, pay] = yield* Effect.forEach(calls, Call.encode);
      const data = pack([
        { to: address, value: 0n, data: set!.data },
        { to: address, value: 5n, data: pay!.data },
      ]);
      const sender = Address.checksum(bob);
      assert.deepStrictEqual(counting.requests, [
        // the sender's code, asked together with the executor's call and not before it
        { method: "eth_getCode", params: [sender, "latest"] },
        {
          method: "eth_call",
          params: [{ from: sender, to: sender, data }, "latest", { [sender]: { code: runtime } }],
        },
      ]);
    }),
  );

  it.effect("asks for the sender's code in the HTTP batch of the executor's call", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(CompiledProbe);
      const { httpUrl } = yield* AnvilNode.AnvilNode;
      const batches: Array<ReadonlyArray<string>> = [];
      const decoder = new TextDecoder();
      const recorded = HttpClient.tapRequest((request) =>
        Effect.sync(() => {
          const body = JSON.parse(decoder.decode((request.body as { body: Uint8Array }).body));
          batches.push(body.map(({ method }: { method: string }) => method));
        }),
      );
      const { results } = yield* Tx.simulate(
        [
          { to: probe, data: Probe.set(7n) },
          { to: probe, data: Probe.value() },
        ],
        { from: bob },
      ).pipe(
        Effect.provide(alone(Transport.http(httpUrl, { batch: {} }))),
        Effect.updateService(HttpClient.HttpClient, recorded),
        Effect.provide(FetchHttpClient.layer),
      );
      // the executor's answer, for an account: it waited for no request more
      assert.deepStrictEqual(results, [0n, 7n]);
      assert.deepStrictEqual(batches, [["eth_getCode", "eth_call"]]);
    }),
  );

  it.effect("is run by the first account of the signer when no sender is given", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(CompiledProbe);
      const signer = holding(bob, alice);
      const user = { sender: bob, origin: bob };
      const one = yield* Tx.simulate({ to: probe, data: Probe.who() }).pipe(signer.provide);
      assert.deepStrictEqual(one.results, [user]);
      for (const way of ways) {
        const { results } = yield* Tx.simulate(
          [
            { to: probe, data: Probe.who() },
            { to: probe, data: Probe.set(1n) },
          ],
          way,
        ).pipe(signer.provide);
        assert.deepStrictEqual(results, [user, 0n], way.method);
      }
      assert.strictEqual(signer.asked(), 1 + ways.length);
      // one that holds none cannot send either
      const failure = yield* Tx.simulate({ to: probe, data: Probe.who() }).pipe(
        holding().provide,
        Effect.flip,
      );
      assert.strictEqual(failure._tag === "SignerError" && failure.reason._tag, "Unauthorized");
    }),
  );

  it.effect("fails with the custom error a call reverts with, and says which call", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(CompiledProbe);
      const calls = [
        { to: probe, data: Probe.set(7n) },
        { to: probe, data: Probe.fail() },
        { to: probe, data: Probe.set(9n) },
      ] as const;
      for (const way of ways) {
        const failure = yield* Effect.flip(Tx.simulate(calls, { from: bob, ...way }));
        assert.instanceOf(failure, Tx.Reverted, way.method);
        assert.strictEqual(failure.call, 1);
        assert.deepStrictEqual(failure.receipts, []);
        assert.instanceOf(failure.reason, Failed);
        // it holds the value the call before it wrote
        assert.deepStrictEqual(fieldsOf(failure.reason), {
          _tag: "Failed",
          sender: bob,
          value: 7n,
        });
        assert.strictEqual(
          failure.message,
          `The second call, fail() at ${probe}, reverted: Failed(sender: ${bob}, value: 7)`,
        );
      }
      // one call fails the same way
      const alone = yield* Effect.flip(
        Tx.simulate({ to: probe, data: Probe.fail() }, { from: bob }),
      );
      assert.instanceOf(alone, Tx.Reverted);
      assert.strictEqual(alone.call, 0);
      assert.deepStrictEqual(fieldsOf(alone.reason), { _tag: "Failed", sender: bob, value: 0n });
      const reverted = `fail() at ${probe} reverted: Failed(sender: ${bob}, value: 0)`;
      assert.strictEqual(alone.message, reverted);
      // the sender piped around the program wins over the signer, which is not asked
      const signer = holding(alice);
      const piped = yield* Tx.simulate(calls[1]).pipe(Tx.from(bob), signer.provide, Effect.flip);
      assert.strictEqual(piped.message, reverted);
      assert.strictEqual(signer.asked(), 0);
    }),
  );

  it.effect("keeps what eth_simulateV1 said of a call that failed without reverting", () =>
    Effect.gen(function* () {
      // code that is one invalid opcode: a call to it fails, and reverts with nothing
      const broken = made(1);
      const calls = [{ to: bob, value: 1n }, { to: broken }] as const;
      const options = { from: alice, stateOverride: placed({ [broken]: "0xfe" }) };
      const said = yield* Effect.flip(Tx.simulate(calls, { ...options, method: "simulateV1" }));
      assert.instanceOf(said, Tx.Reverted);
      assert.strictEqual(said.call, 1);
      assert.instanceOf(said.cause, RpcError.RpcError);
      assert.strictEqual(said.cause.reason._tag, "ExecutionError");
      assert.match(said.cause.message, /invalid .*opcode/i);
      assert.strictEqual(
        said.message,
        `The second call, a call without data to ${broken}, reverted without data (the node said: ${said.cause.message})`,
      );
      // the executor sees that the call failed, and nothing of why: there is no node to say it
      const unsaid = yield* Effect.flip(Tx.simulate(calls, { ...options, method: "override" }));
      assert.instanceOf(unsaid, Tx.Reverted);
      assert.strictEqual(unsaid.call, 1);
      assert.isUndefined(unsaid.cause);
      assert.strictEqual(
        unsaid.message,
        `The second call, a call without data to ${broken}, reverted without data`,
      );
    }),
  );

  it.effect("reads a revert with the errors of the call first, then with those of the others", () =>
    Effect.gen(function* () {
      const address = yield* deploy(CompiledProbe);
      const data = yield* Fn.encode(Probe.fail());
      // a raw call declares no error
      const raw = { to: address, data };
      const alone = yield* Effect.flip(Tx.simulate(raw, { from: bob }));
      assert.instanceOf(alone, Tx.Reverted);
      assert.instanceOf(alone.reason, Revert.Unknown);
      // next to a call of the contract, its revert is one of that contract's errors
      for (const way of ways) {
        const failure = yield* Effect.flip(
          Tx.simulate([{ to: address, data: Probe.set(3n) }, raw], { from: bob, ...way }),
        );
        assert.instanceOf(failure, Tx.Reverted);
        assert.strictEqual(failure.call, 1);
        assert.deepStrictEqual(fieldsOf(failure.reason), {
          _tag: "Failed",
          sender: bob,
          value: 3n,
        });
      }
    }),
  );

  it.effect("answers what a contract asks the sender, where the sender has the executor", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(CompiledProbe);
      const teller = yield* deploy(CompiledTeller);
      const digest = `0x${"11".repeat(32)}` as const;
      const own = Signature.toHex(ok(Secp256k1.sign(digest, aliceKey)));
      const other = Signature.toHex(ok(Secp256k1.sign(digest, bobKey)));
      const calls = [
        { to: probe, data: Probe.hook() },
        { to: probe, data: Probe.signed(digest, own) },
        { to: probe, data: Probe.signed(digest, other) },
        { to: probe, data: Probe.poke() },
        { to: teller, data: Teller.refund(), value: 5n },
        { to: teller, data: Teller.codeSize() },
      ] as const;
      const overridden = yield* Tx.simulate(calls, { from: alice, method: "override" });
      assert.deepStrictEqual(overridden.results, [
        // the token hooks answer, and the sender's own signature is valid
        { erc721: true, erc1155: true, erc1155Batch: true },
        true,
        // another key's is not
        false,
        // an unknown selector gets nothing
        { ok: true, answer: "0x" },
        undefined,
        // and the sender has code, which a contract can see
        BigInt(Hex.size(runtime)),
      ]);
      // with eth_simulateV1 the sender is the account it is: it is asked nothing, and has no code
      const simulated = yield* Tx.simulate(calls, { from: alice, method: "simulateV1" });
      assert.deepStrictEqual(simulated.results, [
        { erc721: false, erc1155: false, erc1155Batch: false },
        false,
        false,
        { ok: true, answer: "0x" },
        undefined,
        0n,
      ]);
    }),
  );

  it.effect("runs for a sender that has code and storage of its own, and leaves both", () =>
    Effect.gen(function* () {
      const sender = yield* deploy(CompiledProbe);
      yield* send(alice, { to: sender, data: Probe.set(7n) });
      const probe = yield* deploy(CompiledProbe);
      const teller = yield* deploy(CompiledTeller);
      const calls = [
        { to: probe, data: Probe.who() },
        { to: probe, data: Probe.pay(), value: 3n },
        { to: teller, data: Teller.codeSize() },
      ] as const;
      const options: Tx.SimulateOptions<Address.Address> = {
        from: sender,
        // what else is put on the sender stays next to the executor: the ether it pays with
        stateOverride: { [sender]: { balance: 3n, stateDiff: { "0x1": "0x2" } } },
      };
      const overridden = yield* Tx.simulate(calls, { ...options, method: "override" });
      assert.deepStrictEqual(overridden.results, [
        { sender, origin: sender },
        3n,
        BigInt(Hex.size(runtime)),
      ]);
      // unnamed, the way is eth_simulateV1: the sender keeps its own code
      const { results } = yield* Tx.simulate(calls, options);
      assert.deepStrictEqual(results, [
        { sender, origin: sender },
        3n,
        BigInt(Hex.size(CompiledProbe.runtime)),
      ]);
      // its own code and storage are as they were
      assert.strictEqual(yield* Eth.getCode(sender, "latest"), CompiledProbe.runtime);
      assert.strictEqual(yield* Probe(sender).value(), 7n);
    }),
  );

  it.effect("runs the calls of a contract with its own code, which a call reaches back to", () =>
    Effect.gen(function* () {
      const sender = yield* deploy(CompiledPool);
      const pool = yield* deploy(CompiledPool);
      // each call supplies into the sender, as a vault funded by Morpho Blue supplies into Blue
      const calls = [
        { to: pool, data: Pool.supplyBack(5n) },
        { to: pool, data: Pool.supplyBack(3n) },
      ] as const;
      const counting = Counting.make();
      const { results, gas } = yield* Tx.simulate(calls, { from: sender }).pipe(counting.provide);
      assert.deepStrictEqual(results, [5n, 8n]);
      assert.strictEqual(gas?.length, 2);
      // the code is asked beside the executor's call, whose answer is then not taken
      assert.deepStrictEqual(methodsOf(counting), ["eth_getCode", "eth_call", "eth_simulateV1"]);
      // the executor named: it took the place of the sender's code, and answers the call back
      // with nothing, which the pool cannot read. The revert of before, without data
      const failure = yield* Effect.flip(Tx.simulate(calls, { from: sender, method: "override" }));
      assert.instanceOf(failure, Tx.Reverted);
      assert.strictEqual(failure.call, 0);
      assert.instanceOf(failure.reason, Revert.Unknown);
      assert.strictEqual(failure.reason.data, "0x");
      // nothing was written to the chain
      assert.strictEqual(yield* Pool(sender).supplied(), 0n);
    }),
  );

  it.effect("runs the calls of an account that delegates (EIP-7702) with eth_simulateV1", () =>
    Effect.gen(function* () {
      const delegate = yield* deploy(CompiledPool);
      const pool = yield* deploy(CompiledPool);
      // bob delegates to the pool's code: its code is the designator, 0xef0100 and the address
      yield* Anvil.setCode(bob, `0xef0100${delegate.slice(2)}`);
      assert.strictEqual(yield* Eth.getCode(bob, "latest"), `0xef0100${delegate.slice(2)}`);
      const calls = [
        { to: pool, data: Pool.supplyBack(5n) },
        { to: pool, data: Pool.supplyBack(3n) },
      ] as const;
      const counting = Counting.make();
      const { results } = yield* Tx.simulate(calls, { from: bob }).pipe(counting.provide);
      // the code it delegates to runs on its storage
      assert.deepStrictEqual(results, [5n, 8n]);
      assert.deepStrictEqual(methodsOf(counting), ["eth_getCode", "eth_call", "eth_simulateV1"]);
      const failure = yield* Effect.flip(Tx.simulate(calls, { from: bob, method: "override" }));
      assert.instanceOf(failure, Tx.Reverted);
      assert.strictEqual(failure.call, 0);
    }),
  );

  it.effect(
    "fails with TxUnsupported for a sender with code on a node without eth_simulateV1",
    () =>
      Effect.gen(function* () {
        const sender = yield* deploy(CompiledPool);
        const pool = yield* deploy(CompiledPool);
        const probe = yield* deploy(CompiledProbe);
        const counting = Counting.make();
        yield* Effect.gen(function* () {
          // calls that reach back to the sender, and calls that do not: the executor's answer is
          // taken for neither, since it cannot tell them apart
          for (const calls of [
            [
              { to: pool, data: Pool.supplyBack(5n) },
              { to: pool, data: Pool.supplyBack(3n) },
            ],
            [
              { to: probe, data: Probe.set(7n) },
              { to: probe, data: Probe.value() },
            ],
          ] as const) {
            const failure = yield* Effect.flip(Tx.simulate(calls, { from: sender }));
            assert.instanceOf(failure, Tx.Unsupported);
            assert.strictEqual(failure.reason._tag, "Simulation");
            assert.strictEqual(
              failure.message,
              "The calls cannot be simulated: the sender has code, which the executor would replace, and the node does not serve eth_simulateV1 (the method eth_simulateV1 does not exist)",
            );
          }
          // the executor is still the way for an account
          const { results } = yield* Tx.simulate(
            [
              { to: probe, data: Probe.set(9n) },
              { to: probe, data: Probe.value() },
            ],
            { from: bob },
          );
          assert.deepStrictEqual(results, [0n, 9n]);
        }).pipe(counting.provide, Refusing.over({ methods: ["eth_simulateV1"] }));
        assert.deepStrictEqual(methodsOf(counting), [
          "eth_getCode",
          "eth_call",
          "eth_simulateV1",
          "eth_getCode",
          "eth_call",
          "eth_simulateV1",
          "eth_getCode",
          "eth_call",
        ]);
      }),
  );

  it.effect("takes the code a state override gives the sender, not the node's", () =>
    Effect.gen(function* () {
      const sender = yield* deploy(CompiledPool);
      const pool = yield* deploy(CompiledPool);
      const probe = yield* deploy(CompiledProbe);
      const counting = Counting.make();
      // an account given the pool's code: that code runs, with eth_simulateV1
      const given = yield* Tx.simulate(
        [
          { to: pool, data: Pool.supplyBack(5n) },
          { to: pool, data: Pool.supplyBack(3n) },
        ],
        {
          from: bob,
          stateOverride: placed({ [bob]: CompiledPool.runtime }),
        },
      ).pipe(counting.provide);
      assert.deepStrictEqual(given.results, [5n, 8n]);
      // a contract given no code: an account for the calls, which the executor runs
      const taken = yield* Tx.simulate(
        [
          { to: probe, data: Probe.who() },
          { to: probe, data: Probe.set(7n) },
        ],
        {
          from: sender,
          stateOverride: placed({ [sender]: "0x" }),
        },
      ).pipe(counting.provide);
      assert.deepStrictEqual(taken.results, [{ sender, origin: sender }, 0n]);
      // and the node is asked for neither code
      assert.deepStrictEqual(methodsOf(counting), ["eth_simulateV1", "eth_call"]);
    }),
  );

  it.effect("gives the same results with the executor and with eth_simulateV1", () =>
    Effect.gen(function* () {
      const token = yield* deploy(CompiledToken);
      const vault = yield* deploy(CompiledVault, token, 100n);
      const calls = [
        { to: token, data: Token.mint(alice, 100n) },
        { to: token, data: Token.approve(vault, 100n) },
        { to: vault, data: Vault.deposit(60n, alice) },
        { to: vault, data: Vault.balanceOf(alice) },
        { to: token, data: Token.balanceOf(alice) },
        { to: vault, data: Vault.maxDeposit(alice) },
      ] as const;
      const [picked, overridden, simulated] = yield* Effect.forEach(ways, (way) =>
        Tx.simulate(calls, { from: alice, ...way }),
      );
      assert.deepStrictEqual(overridden!.results, [undefined, true, 60n, 60n, 40n, 40n]);
      assert.deepStrictEqual(simulated!.results, overridden!.results);
      assert.deepStrictEqual(picked, overridden);

      // and the same failure: the vault takes 100 at most
      const over = [...calls, { to: vault, data: Vault.deposit(41n, alice) }] as const;
      for (const way of ways) {
        const failure = yield* Effect.flip(Tx.simulate(over, { from: alice, ...way }));
        assert.instanceOf(failure, Tx.Reverted);
        assert.strictEqual(failure.call, 6);
        assert.deepStrictEqual(fieldsOf(failure.reason), {
          _tag: "ERC4626ExceededMaxDeposit",
          receiver: alice,
          assets: 41n,
          max: 40n,
        });
      }
    }),
  );

  it.effect("one reason of its revert is caught by name, as the page does: the rest goes on", () =>
    Effect.gen(function* () {
      const token = yield* deploy(CompiledToken);
      const vault = yield* deploy(CompiledVault, token, 100n);
      // `sharesOrMax` of `reference/tx/simulate`, with the fixtures: the shares, or what is left
      const sharesOrMax = (assets: bigint, approved: bigint) =>
        Tx.simulate(
          [
            { to: token, data: Token.mint(alice, 200n) },
            { to: token, data: Token.approve(vault, approved) },
            { to: vault, data: Vault.deposit(assets, alice) },
          ],
          { from: alice },
        ).pipe(
          Effect.map(({ results }) => results[2]),
          Effect.catchReason("TxReverted", "ERC4626ExceededMaxDeposit", (reason) =>
            Effect.succeed(reason.max),
          ),
        );
      assert.strictEqual(yield* sharesOrMax(60n, 60n), 60n);
      assert.strictEqual(yield* sharesOrMax(101n, 101n), 100n);
      // another revert is not that reason: it is still the failure, with which call it was
      const other = yield* Effect.flip(sharesOrMax(60n, 0n));
      assert.instanceOf(other, Tx.Reverted);
      assert.strictEqual(other.call, 2);
      assert.strictEqual(other.reason._tag, "ERC20InsufficientAllowance");
    }),
  );

  it.effect("gives a gas limit per call with eth_simulateV1: enough for each call alone", () =>
    Effect.gen(function* () {
      const token = yield* deploy(CompiledToken);
      const calls = [
        { to: token, data: Token.mint(alice, 10n) },
        { to: token, data: Token.transfer(bob, 4n) },
      ] as const;
      const { gas } = yield* Tx.simulate(calls, { from: alice, method: "simulateV1" });
      // what the node measured, and half as much again
      const encoded = yield* Effect.forEach(calls, Call.encode);
      const [block] = yield* Eth.simulateV1({
        blockStateCalls: [
          { calls: encoded.map(({ to, data }) => ({ from: alice, to: to!, data })) },
        ],
      });
      assert.deepStrictEqual<ReadonlyArray<bigint>>(
        gas,
        block!.calls.map(({ gasUsed }) => (gasUsed * 3n) / 2n),
      );
      // each call is mined with its limit, as a transaction of its own
      for (const [index, { to, data }] of encoded.entries()) {
        const receipt = yield* Eth.sendTransactionSync({
          from: alice,
          to: to!,
          data,
          // the method was named: the limits are a list, with nothing to check
          gas: gas[index]!,
        });
        assert.strictEqual(receipt.status, "success", `call ${index}`);
      }
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }),
  );

  it.effect("falls back on eth_simulateV1 for a node that refuses overrides, and remembers", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(CompiledProbe);
      const calls = [
        { to: probe, data: Probe.set(7n) },
        { to: probe, data: Probe.value() },
      ] as const;
      const counting = Counting.make();
      yield* Effect.gen(function* () {
        const first = yield* Tx.simulate(calls, { from: bob });
        assert.deepStrictEqual(first.results, [0n, 7n]);
        assert.strictEqual(first.gas?.length, 2);
        assert.deepStrictEqual(methodsOf(counting), ["eth_getCode", "eth_call", "eth_simulateV1"]);
        // the node is not asked for an override again, nor for the sender's code
        const second = yield* Tx.simulate(calls, { from: bob });
        assert.deepStrictEqual(second, first);
        assert.deepStrictEqual(methodsOf(counting), [
          "eth_getCode",
          "eth_call",
          "eth_simulateV1",
          "eth_simulateV1",
        ]);
        // unless the override is asked for by name: the node refuses it again
        const forced = yield* Effect.flip(Tx.simulate(calls, { from: bob, method: "override" }));
        assert.instanceOf(forced, Tx.Unsupported);
        assert.strictEqual(forced.reason._tag, "Simulation");
        assert.strictEqual(
          forced.message,
          "The calls cannot be simulated: the node refused a state override (too many arguments, want at most 2)",
        );
        assert.strictEqual(counting.count("eth_call"), 2);
        // one call needs no override
        const { results } = yield* Tx.simulate(calls[1], { from: bob });
        assert.deepStrictEqual(results, [0n]);
      }).pipe(counting.provide, Refusing.over({ stateOverrides: true }));
    }),
  );

  it.effect("falls back on eth_simulateV1 for a node that ignores overrides", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(CompiledProbe);
      const counting = Counting.make();
      // a node that takes the third param of eth_call and does nothing with it
      const ignoring = Effect.updateService(Transport.Transport, (inner) =>
        Transport.Transport.of({
          request: (method, params) =>
            inner.request(
              method,
              method === "eth_call" && Array.isArray(params) ? params.slice(0, 2) : params,
            ),
        }),
      );
      const { results } = yield* Tx.simulate(
        [
          { to: probe, data: Probe.set(7n) },
          { to: probe, data: Probe.value() },
        ],
        { from: bob },
      ).pipe(counting.provide, ignoring);
      // the sender has no code: nothing ran, and that is not read as two successes
      assert.deepStrictEqual(results, [0n, 7n]);
      assert.deepStrictEqual(methodsOf(counting), ["eth_getCode", "eth_call", "eth_simulateV1"]);
    }),
  );

  it.effect("fails with TxUnsupported on a node that serves neither way", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(CompiledProbe);
      const calls = [
        { to: probe, data: Probe.set(7n) },
        { to: probe, data: Probe.value() },
      ] as const;
      const neither = Refusing.over({ stateOverrides: true, methods: ["eth_simulateV1"] });
      const failure = yield* Effect.flip(Tx.simulate(calls, { from: bob })).pipe(neither);
      assert.instanceOf(failure, Tx.Unsupported);
      assert.strictEqual(failure.reason._tag, "Simulation");
      assert.strictEqual(
        failure.message,
        "The calls cannot be simulated: the node refused a state override (too many arguments, want at most 2), and the node does not serve eth_simulateV1 (the method eth_simulateV1 does not exist)",
      );
      // a way asked for by name is not replaced by the other
      const withoutV1 = Refusing.over({ methods: ["eth_simulateV1"] });
      const forced = yield* Effect.flip(
        Tx.simulate(calls, { from: bob, method: "simulateV1" }),
      ).pipe(withoutV1);
      assert.instanceOf(forced, Tx.Unsupported);
      assert.strictEqual(
        forced.message,
        "The calls cannot be simulated: the node does not serve eth_simulateV1 (the method eth_simulateV1 does not exist)",
      );
      // and the executor is enough where it is taken
      assert.deepStrictEqual((yield* Tx.simulate(calls, { from: bob }).pipe(withoutV1)).results, [
        0n,
        7n,
      ]);
    }),
  );

  it.effect("runs a deployment among several calls with eth_simulateV1", () =>
    Effect.gen(function* () {
      const nonce = yield* Eth.getTransactionCount(alice, "latest");
      const created = getContractAddress({
        from: alice,
        nonce: BigInt(nonce),
      }).toLowerCase() as Address.Address;
      const deployment = { data: CompiledProbe.creation };
      const calls = [
        deployment,
        { to: created, data: Probe.set(5n) },
        { to: created, data: Probe.value() },
      ] as const;
      const counting = Counting.make();
      const { results, gas } = yield* Tx.simulate(calls, { from: alice }).pipe(counting.provide);
      // a deployment returns the code of the contract, which the next calls reach
      assert.deepStrictEqual(results, [CompiledProbe.runtime, 0n, 5n]);
      assert.strictEqual(gas?.length, 3);
      assert.deepStrictEqual(methodsOf(counting), ["eth_simulateV1"]);

      // the executor creates no contract: asked for by name, nothing is sent
      const forced = yield* Effect.flip(
        Tx.simulate(calls, { from: alice, method: "override" }),
      ).pipe(counting.provide);
      assert.instanceOf(forced, Tx.Unsupported);
      assert.strictEqual(
        forced.message,
        "The calls cannot be simulated: a call creates a contract, which the executor placed on the sender does not do",
      );
      assert.strictEqual(counting.requests.length, 1);
      // a node without eth_simulateV1 is told both reasons, and is still asked for an override later
      yield* Effect.gen(function* () {
        const failure = yield* Effect.flip(Tx.simulate(calls, { from: alice }));
        assert.instanceOf(failure, Tx.Unsupported);
        assert.strictEqual(
          failure.message,
          "The calls cannot be simulated: a call creates a contract, which the executor placed on the sender does not do, and the node does not serve eth_simulateV1 (the method eth_simulateV1 does not exist)",
        );
        const { results } = yield* Tx.simulate(
          [
            { to: created, data: Probe.set(1n) },
            { to: created, data: Probe.value() },
          ],
          {
            from: alice,
            stateOverride: { [created]: { code: CompiledProbe.runtime } },
          },
        );
        assert.deepStrictEqual(results, [0n, 1n]);
      }).pipe(Refusing.over({ methods: ["eth_simulateV1"] }));
      // alone, a deployment is a plain eth_call
      assert.deepStrictEqual((yield* Tx.simulate(deployment, { from: alice })).results, [
        CompiledProbe.runtime,
      ]);
    }),
  );

  it.effect("runs at the block and over the state the options give", () =>
    Effect.gen(function* () {
      const address = yield* deploy(CompiledProbe);
      const { blockNumber } = yield* send(alice, { to: address, data: Probe.set(7n) });
      yield* send(alice, { to: address, data: Probe.set(9n) });
      const calls = [
        { to: address, data: Probe.set(1n) },
        { to: address, data: Probe.value() },
      ] as const;
      for (const way of ways) {
        const now = yield* Tx.simulate(calls, { from: bob, ...way });
        assert.deepStrictEqual(now.results, [9n, 1n], way.method);
        const before = yield* Tx.simulate(calls, { from: bob, block: blockNumber, ...way });
        assert.deepStrictEqual(before.results, [7n, 1n], way.method);
        // the block of the program, when the options give none
        const inside = Tx.simulate(calls, { from: bob, ...way }).pipe(Call.block(blockNumber));
        assert.deepStrictEqual((yield* inside).results, [7n, 1n], way.method);
        // `value` is the first slot of the contract
        const pretended = yield* Tx.simulate(calls, {
          from: bob,
          stateOverride: { [address]: { stateDiff: { "0x0": "0x2a" } } },
          ...way,
        });
        assert.deepStrictEqual(pretended.results, [42n, 1n], way.method);
      }
      const alone = yield* Tx.simulate(
        { to: address, data: Probe.value() },
        {
          from: bob,
          block: blockNumber,
          stateOverride: { [address]: { stateDiff: { "0x0": "0x2a" } } },
        },
      );
      assert.deepStrictEqual(alone.results, [42n]);
    }),
  );

  it.effect("runs in the block the options pretend, one call or several, whichever the way", () =>
    Effect.gen(function* () {
      const at = yield* deploy(CompiledWindow);
      const head = yield* Eth.getBlockByNumber("latest", false);
      const blockOverride = { time: head!.timestamp + 600n, number: head!.number! + 50n };
      const seen = { number: blockOverride.number, time: blockOverride.time };
      const from = bob;
      const look = { to: at, data: Window.look() };
      const alone = yield* Tx.simulate(look, { from, blockOverride });
      assert.deepStrictEqual(alone.results, [seen]);
      for (const way of ways) {
        const given = yield* Tx.simulate([look, look], { from, blockOverride, ...way });
        assert.deepStrictEqual(given.results, [seen, seen], way.method);
        // piped around it, and what it is given wins
        const piped = Tx.simulate([look, look], { from, ...way }).pipe(
          Call.blockOverride(blockOverride),
        );
        assert.deepStrictEqual((yield* piped).results, [seen, seen], way.method);
        const other = { ...blockOverride, time: blockOverride.time + 1n };
        const both = Tx.simulate([look, look], { from, ...way, blockOverride: other });
        const later = { ...seen, time: other.time };
        assert.deepStrictEqual(
          (yield* both.pipe(Call.blockOverride(blockOverride))).results,
          [later, later],
          way.method,
        );
      }
      // the revert of a door that is closed in ten minutes, before anything is sent
      const enter = { to: at, data: Window.enter(blockOverride.time) };
      yield* Tx.simulate(enter, { from });
      const failure = yield* Effect.flip(Tx.simulate(enter, { from, blockOverride }));
      assert.instanceOf(failure, Tx.Reverted);
      assert.instanceOf(failure.reason, Closed);
    }),
  );

  it.effect("does not take a node that refuses a block for one that refuses the executor", () =>
    Effect.gen(function* () {
      const at = yield* deploy(CompiledWindow);
      const head = yield* Eth.getBlockByNumber("latest", false);
      const blockOverride = { time: head!.timestamp + 600n };
      const calls = [
        { to: at, data: Window.look() },
        { to: at, data: Window.look() },
      ] as const;
      const counting = Counting.make();
      yield* Effect.gen(function* () {
        const { results } = yield* Tx.simulate(calls, { from: bob, blockOverride });
        assert.strictEqual(results[0].time, blockOverride.time);
        // the executor is still asked for what has no block to pretend
        yield* Tx.simulate(calls, { from: bob });
      }).pipe(counting.provide, Refusing.over({ blockOverrides: true }));
      assert.deepStrictEqual(methodsOf(counting), [
        "eth_getCode",
        "eth_call",
        "eth_simulateV1",
        "eth_getCode",
        "eth_call",
      ]);
    }),
  );

  it.effect("fails with an AbiError for a call that does not encode, before any request", () =>
    Effect.gen(function* () {
      const token = yield* deploy(CompiledToken);
      const counting = Counting.make();
      const calls = [
        { to: token, data: Token.mint(alice, 1n) },
        { to: token, data: Token.transfer(bob, -1n) },
      ] as const;
      const failure = yield* Effect.flip(Tx.simulate(calls, { from: alice })).pipe(
        counting.provide,
      );
      assert.strictEqual(failure._tag, "AbiError");
      assert.deepStrictEqual(counting.requests, []);
    }),
  );

  it.effect("fails with an AbiError for a call that returned what its function does not", () =>
    Effect.gen(function* () {
      // an account has no code: the call succeeds and returns nothing
      const calls = [
        { to: bob, data: Token.balanceOf(alice) },
        { to: bob, data: Token.totalSupply() },
      ] as const;
      for (const way of ways) {
        const failure = yield* Effect.flip(Tx.simulate(calls, { from: alice, ...way }));
        assert.strictEqual(failure._tag, "AbiError", way.method);
      }
    }),
  );

  it.effect("asks nothing for no call", () =>
    Effect.gen(function* () {
      const counting = Counting.make();
      const signer = holding(alice);
      const none = yield* Tx.simulate([]).pipe(counting.provide, signer.provide);
      assert.deepStrictEqual(none, { results: [], gas: undefined });
      const measured = yield* Tx.simulate([], { method: "simulateV1" }).pipe(
        counting.provide,
        signer.provide,
      );
      assert.deepStrictEqual(measured, { results: [], gas: [] });
      assert.deepStrictEqual(counting.requests, []);
      assert.strictEqual(signer.asked(), 0);
    }),
  );
});
