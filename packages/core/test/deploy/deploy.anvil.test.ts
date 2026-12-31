import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Abi, Address, Deploy, Err, Hash, Signer, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import { Probe, Token } from "../contract/definitions.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import * as TreasuryCode from "../fixtures/contracts/Treasury.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import * as Refusing from "../harness/refusing.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";

const Treasury = Abi.fromJson(TreasuryCode.abi);
const deployTreasury = Deploy.fromJson(TreasuryCode.abi, TreasuryCode.creation);
const deployProbe = Deploy.fromJson(ProbeCode.abi, ProbeCode.creation);
const deployToken = Deploy.fromJson(TokenCode.abi, TokenCode.creation);

const salt = Hash.keccak256Utf8("treasury v1");
const owner = `0x${"0e".repeat(20)}` as Address.Address;

/** A treasury with no contract to ask for the highest cap. */
const treasury = (cap: bigint) => deployTreasury("Main", owner, cap, Address.zero);

/** The reason of a revert, by its tag. */
const reasonOf = (error: { readonly _tag: string }) =>
  error instanceof Tx.Reverted ? error.reason._tag : error._tag;

/** The two signers of a program: one that asks a node to sign, and a key of its own. */
const signers = { node: TestSigner.layer(), key: Alice };

anvil("Deploy: a plain deployment", (it) => {
  for (const [name, signer] of Object.entries(signers)) {
    it.effect(`is sent as any call, with its arguments and ether (${name})`, () =>
      Effect.gen(function* () {
        const [alice] = yield* Eth.accounts();
        const at = yield* treasury(100n).pipe(
          Tx.value(7n),
          Tx.send,
          Effect.flatMap(Deploy.deployed),
        );
        const deployed = Treasury(at);
        assert.deepStrictEqual(
          yield* Effect.all([
            deployed.name(),
            deployed.owner(),
            deployed.cap(),
            deployed.deployer(),
          ]),
          ["Main", owner, 100n, alice!],
        );
        assert.strictEqual(yield* Eth.getBalance(at), 7n);
      }).pipe(Effect.provide(signer), quickly),
    );
  }

  it.effect("its constructor reverts with an error of the ABI", () =>
    Effect.gen(function* () {
      const zero = yield* treasury(0n).pipe(Tx.send, Effect.flip);
      assert.strictEqual(reasonOf(zero), "CapIsZero");
      const caught = yield* treasury(1n).pipe(
        Tx.value(2n),
        Tx.send,
        Effect.catchReason("TxReverted", "AboveCap", ({ sent, cap }) =>
          Effect.succeed([sent, cap]),
        ),
      );
      assert.deepStrictEqual(caught, [2n, 1n]);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("reverts without data for the two common mistakes, and says to look at them", () =>
    Effect.gen(function* () {
      const said = <A, E extends Error, R>(run: Effect.Effect<A, E, R>) =>
        Effect.map(Effect.flip(run), ({ message }) => message);
      const [from] = yield* Eth.accounts();
      // the runtime bytecode, in place of the creation one
      const runtime = Deploy.make(TokenCode.runtime)();
      const isIt = "a deployment reverted without data: is it the creation bytecode?";
      assert.strictEqual(yield* said(Tx.simulate(runtime, { from: from! })), isIt);
      assert.strictEqual(yield* said(Tx.send(runtime)), isIt);
      // ether, to a constructor that takes none
      const paid = { data: ProbeCode.creation, value: 1n };
      const takes =
        "a deployment reverted without data: is it the creation bytecode, and does the constructor take ether?";
      assert.strictEqual(yield* said(Tx.simulate(paid, { from: from! })), takes);
      assert.strictEqual(yield* said(Tx.send(paid)), takes);
      // through the factory
      const salted = runtime.pipe(Deploy.deterministic(salt));
      assert.match(
        yield* said(Tx.simulate(salted, { from: from! })),
        /^constructor\(\) at 0x4e59\w+ reverted without data: is it the creation bytecode\?$/,
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("is simulated: it gives the code the contract is left with", () =>
    Effect.gen(function* () {
      const from = yield* first;
      const { results } = yield* Tx.simulate(deployProbe(), { from });
      assert.deepStrictEqual(results, [ProbeCode.runtime]);
      const error = yield* Effect.flip(Tx.simulate(treasury(0n), { from }));
      assert.strictEqual(reasonOf(error), "CapIsZero");
    }),
  );

  it.effect("several go out together with a key, each with its receipt", () =>
    Effect.gen(function* () {
      const calls = [treasury(1n), deployToken(), treasury(3n)];
      assert.strictEqual((yield* Tx.plan(calls)).length, 1);
      const receipts = yield* Tx.send(calls);
      const [first, , third] = yield* Effect.forEach(receipts, Deploy.deployed);
      assert.strictEqual(yield* Treasury(first!).cap(), 1n);
      assert.strictEqual(yield* Treasury(third!).cap(), 3n);
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("Deploy.deterministic", (it) => {
  it.effect("puts the contract at the address it says, for anyone who sends it", () =>
    Effect.gen(function* () {
      const deployment = treasury(100n).pipe(Tx.value(7n), Deploy.deterministic(salt));
      const at = yield* Deploy.address(deployment);
      const before = yield* Effect.flip(Deploy.find(deployment));
      assert.strictEqual(before._tag, "NotDeployed");
      assert.strictEqual(before._tag === "NotDeployed" && before.at, at);
      assert.deepStrictEqual((yield* Tx.simulate(deployment, { from: yield* first })).results, [
        at,
      ]);

      const receipt = yield* Tx.send(deployment);
      assert.strictEqual(yield* Deploy.find(deployment), at);
      assert.strictEqual(yield* Treasury(at).cap(), 100n);
      assert.strictEqual(yield* Eth.getBalance(at), 7n);
      // it is the factory that ran the constructor
      assert.strictEqual(yield* Treasury(at).deployer(), Deploy.factory);

      // its receipt names no contract, and the failure says who does
      const error = yield* Effect.flip(Deploy.deployed(receipt));
      assert.strictEqual(error._tag, "NotDeployed");
      assert.strictEqual(error.receipt, receipt);
      assert.include(error.message, "Deploy.find");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the same one again: AlreadyDeployed, with the address", () =>
    Effect.gen(function* () {
      const deployment = treasury(100n).pipe(Deploy.deterministic(salt));
      yield* Tx.send(deployment);
      const at = yield* Deploy.address(deployment);
      const found = yield* deployment.pipe(
        Tx.send,
        Effect.as("sent"),
        Effect.catchReason("TxReverted", "AlreadyDeployed", (error) => Effect.succeed(error.at)),
      );
      assert.strictEqual(found, at);
      // another salt is another contract
      yield* treasury(100n).pipe(Deploy.deterministic(Hash.keccak256Utf8("v2")), Tx.send);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the error of the constructor, which the factory hides, with a node that signs", () =>
    Effect.gen(function* () {
      const error = yield* treasury(0n).pipe(Deploy.deterministic(salt), Tx.send, Effect.flip);
      assert.strictEqual(reasonOf(error), "CapIsZero");
      // with ether, which the factory does not hold
      const above = yield* treasury(1n).pipe(
        Tx.value(2n),
        Deploy.deterministic(salt),
        Tx.send,
        Effect.flip,
      );
      assert.strictEqual(reasonOf(above), "AboveCap");
    }).pipe(Effect.provide(signers.node), quickly),
  );

  it.effect("mined and reverted, the reason is read the same way", () =>
    Effect.gen(function* () {
      const [alice] = yield* Eth.accounts();
      const mined = (deployment: ReturnType<typeof through>) =>
        Effect.gen(function* () {
          // a gas limit that is set is not estimated: the transaction goes out, and reverts
          const pending = yield* Tx.submit(deployment, { fields: { gas: 3_000_000n } });
          return yield* Tx.wait(pending, { errors: Err.of([deployment]) }).pipe(Effect.flip);
        });
      const through = (cap: bigint) => treasury(cap).pipe(Deploy.deterministic(salt));
      const zero = yield* mined(through(0n));
      assert.strictEqual(reasonOf(zero), "CapIsZero");
      yield* Tx.send(through(5n));
      const again = yield* mined(through(5n));
      assert.strictEqual(reasonOf(again), "AlreadyDeployed");
      assert.strictEqual(again instanceof Tx.Reverted && again.receipts.length, 1);
      assert.strictEqual(again instanceof Tx.Reverted && again.receipts[0]!.from, alice);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a contract too large fails before it is signed, with what the node says of it", () =>
    Effect.gen(function* () {
      // PUSH3 size, PUSH0, RETURN: a contract of that many zeros
      const zeros = (size: number) =>
        Deploy.make(`0x62${size.toString(16).padStart(6, "0")}5ff3`)();
      const counting = Counting.make();
      const [plain, through] = yield* Effect.gen(function* () {
        return [
          yield* zeros(65_537).pipe(Tx.send, Effect.flip),
          yield* zeros(65_537).pipe(Deploy.deterministic(salt), Tx.send, Effect.flip),
        ] as const;
      }).pipe(Effect.provide(Alice), counting.provide);
      assert.strictEqual(plain._tag, "TxReverted");
      assert.include(plain.message, "CreateContractSizeLimit");
      // the factory reverts with no data: what the node says of the contract is asked
      assert.strictEqual(through._tag, "TxReverted");
      assert.include(through.message, "CreateContractSizeLimit");
      const sent = counting.requests.map(({ method }) => method).filter((m) => /send/i.test(m));
      assert.deepStrictEqual(sent, []);
    }),
  );

  it.effect("simulated with the calls that use it, and after calls it depends on", () =>
    Effect.gen(function* () {
      const [alice] = yield* Eth.accounts();
      const deployment = treasury(100n).pipe(Deploy.deterministic(salt));
      const at = yield* Deploy.address(deployment);
      const raise = Treasury(at).raise(200n);
      const { results } = yield* Tx.simulate([deployment, raise], { from: alice! });
      assert.deepStrictEqual(results, [at, undefined]);

      // the highest cap is written by the call before: the chain alone says 0
      const probe = yield* deployProbe().pipe(Tx.send, Effect.flatMap(Deploy.deployed));
      const asking = (cap: bigint) =>
        deployTreasury("Main", owner, cap, probe).pipe(Deploy.deterministic(salt));
      const calls = [Probe(probe).set(50n), asking(50n)] as const;
      const ran = yield* Tx.simulate(calls, { from: alice! });
      assert.deepStrictEqual(ran.results, [0n, yield* Deploy.address(asking(50n))]);
      const refused = yield* Effect.flip(Tx.simulate([calls[0], asking(51n)], { from: alice! }));
      assert.deepStrictEqual(
        refused instanceof Tx.Reverted &&
          refused.reason._tag === "CapTooHigh" && [
            refused.call,
            refused.reason.cap,
            refused.reason.most,
          ],
        [1, 51n, 50n],
      );
      // a node without eth_simulateV1 cannot say it: the reason stays unknown
      const unknown = yield* Tx.simulate([calls[0], asking(51n)], { from: alice! }).pipe(
        Refusing.over({ methods: ["eth_simulateV1"] }),
        Effect.flip,
      );
      assert.strictEqual(reasonOf(unknown), "RevertUnknown");
      // the same deployment twice in one list
      const twice = yield* Effect.flip(Tx.simulate([deployment, deployment], { from: alice! }));
      assert.strictEqual(reasonOf(twice), "AlreadyDeployed");
      assert.strictEqual(twice instanceof Tx.Reverted && twice.call, 1);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect(
    "on a chain without the factory, nothing is sent, and `find` tells of one further down a list",
    () =>
      Effect.gen(function* () {
        yield* Anvil.setCode(Deploy.factory, "0x");
        const before = yield* Eth.getBalance(Deploy.factory, "latest");
        const deployment = treasury(1n).pipe(Tx.value(7n), Deploy.deterministic(salt));
        const simulated = yield* Effect.flip(Tx.simulate(deployment));
        assert.strictEqual(simulated._tag, "AbiError");
        assert.include(simulated.message, "may not have it");
        const refused = yield* Effect.flip(Tx.send(deployment));
        assert.strictEqual(refused._tag, "TxNoContract");
        // the first call of a list is the one that is looked at
        const receipts = yield* Tx.send([{ to: Address.zero, value: 1n }, deployment]);
        assert.deepStrictEqual(
          receipts.map(({ status }) => status),
          ["success", "success"],
        );
        assert.strictEqual(yield* Eth.getBalance(Deploy.factory, "latest"), before + 7n);
        const error = yield* Effect.flip(Deploy.find(deployment));
        assert.strictEqual(error._tag, "NotDeployed");
        assert.include(error.message, Deploy.factory);
      }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the requests: none for the address, one to find it, and more only on a revert", () =>
    Effect.gen(function* () {
      const asked = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          const counting = Counting.make();
          yield* effect.pipe(counting.provide, Effect.exit);
          return counting.requests.map(({ method }) => method);
        });
      const from = yield* first;
      const deployment = treasury(100n).pipe(Deploy.deterministic(salt));
      assert.deepStrictEqual(yield* asked(Deploy.address(deployment)), []);
      assert.deepStrictEqual(yield* asked(Deploy.find(deployment)), ["eth_getCode"]);
      assert.deepStrictEqual(yield* asked(Tx.simulate(deployment, { from })), ["eth_call"]);
      assert.deepStrictEqual(
        yield* asked(Tx.simulate(treasury(0n).pipe(Deploy.deterministic(salt)), { from })),
        ["eth_call", "eth_getCode", "eth_call"],
      );
      assert.deepStrictEqual(yield* asked(Tx.simulate(treasury(0n), { from })), ["eth_call"]);
    }),
  );
});

/** The first account of the node: it holds ether. */
const first = Effect.map(Eth.accounts(), ([account]) => account!);

anvil("Deploy.deployed", (it) => {
  it.effect("a transaction that reverted deployed nothing, though the node names an address", () =>
    Effect.gen(function* () {
      const pending = yield* Tx.submit(treasury(0n), { fields: { gas: 3_000_000n } });
      const hash = pending._tag === "Transactions" ? pending.hashes[0]! : assert.fail();
      const receipt = yield* Effect.repeat(Eth.getTransactionReceipt(hash), {
        until: (receipt) => receipt !== null,
      });
      assert.strictEqual(receipt!.status, "reverted");
      const error = yield* Effect.flip(Deploy.deployed(receipt!));
      assert.include(error.message, "reverted");
    }).pipe(Effect.provide(Alice)),
  );
});

anvil("Deploy: the block a contract was deployed at", (it) => {
  /** The one the reference page of `Deploy` gives. */
  const deployedAt = (contract: Address.Address) =>
    Effect.gen(function* () {
      let first = 0n;
      let last = yield* Eth.blockNumber();
      if ((yield* Eth.getCode(contract, last)) === "0x") return undefined;
      while (first < last) {
        const middle = (first + last) / 2n;
        if ((yield* Eth.getCode(contract, middle)) === "0x") first = middle + 1n;
        else last = middle;
      }
      return first;
    });

  it.effect("is found with `eth_getCode`", () =>
    Effect.gen(function* () {
      yield* Anvil.mine(5);
      const receipt = yield* deployToken().pipe(Tx.send);
      const token = yield* Deploy.deployed(receipt);
      yield* Anvil.mine(20);
      assert.strictEqual(yield* deployedAt(token), receipt.blockNumber);
      assert.strictEqual(yield* deployedAt(owner), undefined);
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("Deploy: in a wallet", (it) => {
  const wallet = Effect.gen(function* () {
    const alice = yield* first;
    const made = yield* TestWallet.make({ accounts: [alice], permitted: true });
    const signed = Effect.map(made.requests, (requests) =>
      requests
        .map(({ method }) => method)
        .filter((method) => /^(eth_sendTransaction|wallet_sendCalls)$/.test(method)),
    );
    return { alice, signed, sign: Effect.provide(Signer.wallet(made.provider)) };
  });

  it.effect("a plain deployment is a signature of its own, between the calls around it", () =>
    Effect.gen(function* () {
      const { alice, sign, signed } = yield* wallet;
      yield* Effect.gen(function* () {
        const token = yield* deployToken().pipe(Tx.send, Effect.flatMap(Deploy.deployed));
        const mint = Token(token).mint(alice, 1n);
        const calls = [mint, mint, treasury(9n), mint] as const;
        const steps = yield* Tx.plan(calls);
        assert.deepStrictEqual(
          steps.map((step) => [step.calls.length, step.atomic]),
          [
            [2, true],
            [1, true],
            [1, true],
          ],
        );
        const receipts = yield* Tx.send(calls);
        assert.strictEqual(receipts.length, 3);
        assert.strictEqual(yield* Treasury(yield* Deploy.deployed(receipts[1]!)).cap(), 9n);
        assert.strictEqual(yield* Token(token).balanceOf(alice), 3n);
      }).pipe(sign);
      assert.deepStrictEqual(yield* signed, [
        "eth_sendTransaction",
        "wallet_sendCalls",
        "eth_sendTransaction",
        "eth_sendTransaction",
      ]);
    }).pipe(quickly),
  );

  it.effect("a deterministic one goes in the batch, with the calls that use it", () =>
    Effect.gen(function* () {
      const { sign, signed } = yield* wallet;
      const deployment = treasury(100n).pipe(Deploy.deterministic(salt));
      yield* Effect.gen(function* () {
        const at = yield* Deploy.address(deployment);
        yield* Tx.send([deployment, Treasury(at).raise(200n)], { batch: "atomic" });
        assert.strictEqual(yield* Treasury(yield* Deploy.find(deployment)).cap(), 200n);
      }).pipe(sign);
      assert.deepStrictEqual(yield* signed, ["wallet_sendCalls"]);
    }).pipe(quickly),
  );

  it.effect("all or nothing with a plain one is refused before the wallet is asked", () =>
    Effect.gen(function* () {
      const { alice, sign, signed } = yield* wallet;
      const calls = [{ to: owner, value: 1n }, treasury(1n)] as const;
      const refused = Effect.gen(function* () {
        const planned = yield* Effect.flip(Tx.plan(calls, { batch: "atomic" }));
        const sent = yield* Effect.flip(Tx.send(calls, { batch: "atomic" }));
        // a step written by hand
        const { chainId } = (yield* Tx.plan(calls[0]))[0]!;
        const step = { _tag: "Calls", calls, atomic: true, from: alice, chainId } as const;
        const submitted = yield* Effect.flip(Tx.submit(step));
        // a capability is asked with wallet_sendCalls
        const paid = yield* Effect.flip(
          Tx.send(calls[1], { capabilities: { paymasterService: { url: "https://example.com" } } }),
        );
        return [planned, sent, submitted, paid];
      });
      for (const error of yield* refused.pipe(sign)) {
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Creation");
        assert.include(error.message, "Deploy.deterministic");
      }
      assert.deepStrictEqual(yield* signed, []);
    }).pipe(quickly),
  );
});
