import { assert } from "@effect/vitest";
import { Effect } from "effect";
import {
  type Abi,
  decodeErrorResult,
  decodeEventLog,
  decodeFunctionResult,
  encodeFunctionData,
  hashMessage,
} from "viem";
import { type Address, Hex } from "../../src/index.ts";
import { Eth, type Receipt, Wallet } from "../../src/rpc.ts";
import * as Batch from "../../src/internal/bytecode/Batch.ts";
import * as Nft from "../fixtures/contracts/Nft.ts";
import * as Probe from "../fixtures/contracts/Probe.ts";
import * as Token from "../fixtures/contracts/Token.ts";
import * as Vault from "../fixtures/contracts/Vault.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";

// The fixtures are read with viem, from the ABI the compiler gave: what a test of this library
// compares its own definitions with.

/** The first two accounts of the node. */
const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

/** Sends a call as a transaction and waits for its receipt. */
const send = (from: Address.Address, to: Address.Address, data: Hex.Hex, value = 0n) =>
  Eth.sendTransactionSync({ from, to, data, value });

/** The events of a receipt, by name, with their arguments in lowercase where they are addresses. */
const events = (abi: Abi, receipt: Receipt.Receipt) =>
  receipt.logs.map(({ data, topics }) => {
    const [signature, ...indexed] = topics;
    const event = decodeEventLog({ abi, data, topics: [signature!, ...indexed] });
    return {
      name: String(event.eventName),
      topics: topics.length,
      args: lowercase(event.args),
    };
  });

/** The custom error a call reverts with, by name. */
const revert = <A, R>(abi: Abi, call: Effect.Effect<A, { readonly _tag: string }, R>) =>
  Effect.map(Effect.flip(call), (error) => {
    const data = "reason" in error ? (error.reason as { readonly data?: Hex.Hex }).data : undefined;
    const { errorName, args } = decodeErrorResult({ abi, data: data! });
    return { name: errorName, args: lowercase(args) };
  });

/** viem gives addresses with their checksum: the tests compare them as this library has them. */
const lowercase = (args: unknown): unknown =>
  Array.isArray(args)
    ? args.map(lowercase)
    : typeof args === "object" && args !== null
      ? Object.fromEntries(Object.entries(args).map(([key, value]) => [key, lowercase(value)]))
      : typeof args === "string"
        ? args.toLowerCase()
        : args;

anvil("fixtures: Token", (it) => {
  const call = encodeFunctionData<typeof Token.abi>;
  const read = (token: Address.Address, account: Address.Address) =>
    Effect.map(
      Eth.call({
        to: token,
        data: call({ abi: Token.abi, functionName: "balanceOf", args: [account] }),
      }),
      (data) => decodeFunctionResult({ abi: Token.abi, functionName: "balanceOf", data }),
    );

  it.effect("mints and moves tokens, with the standard events", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const token = yield* deploy(Token);
      const minted = yield* send(
        alice,
        token,
        call({ abi: Token.abi, functionName: "mint", args: [alice, 10n] }),
      );
      assert.deepStrictEqual(events(Token.abi, minted), [
        {
          name: "Transfer",
          topics: 3,
          args: { from: `0x${"00".repeat(20)}`, to: alice, value: 10n },
        },
      ]);
      const approved = yield* send(
        alice,
        token,
        call({ abi: Token.abi, functionName: "approve", args: [bob, 4n] }),
      );
      assert.deepStrictEqual(events(Token.abi, approved), [
        { name: "Approval", topics: 3, args: { owner: alice, spender: bob, value: 4n } },
      ]);
      yield* send(
        bob,
        token,
        call({ abi: Token.abi, functionName: "transferFrom", args: [alice, bob, 4n] }),
      );
      assert.strictEqual(yield* read(token, alice), 6n);
      assert.strictEqual(yield* read(token, bob), 4n);
    }),
  );

  it.effect("reverts with the errors of ERC-6093", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const token = yield* deploy(Token);
      const transfer = call({ abi: Token.abi, functionName: "transfer", args: [bob, 1n] });
      assert.deepStrictEqual(
        yield* revert(Token.abi, Eth.call({ from: alice, to: token, data: transfer })),
        { name: "ERC20InsufficientBalance", args: [alice, 0n, 1n] },
      );
      const pull = call({ abi: Token.abi, functionName: "transferFrom", args: [alice, bob, 1n] });
      assert.deepStrictEqual(
        yield* revert(Token.abi, Eth.call({ from: bob, to: token, data: pull })),
        { name: "ERC20InsufficientAllowance", args: [bob, 0n, 1n] },
      );
    }),
  );
});

anvil("fixtures: Vault", (it) => {
  const call = encodeFunctionData<typeof Vault.abi>;
  const maxDeposit = (vault: Address.Address, receiver: Address.Address) =>
    Effect.map(
      Eth.call({
        to: vault,
        data: call({ abi: Vault.abi, functionName: "maxDeposit", args: [receiver] }),
      }),
      (data) => decodeFunctionResult({ abi: Vault.abi, functionName: "maxDeposit", data }),
    );

  it.effect("takes a deposit up to its cap, and gives it back", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const token = yield* deploy(Token);
      const vault = yield* deploy(Vault, token, 100n);
      yield* send(
        alice,
        token,
        encodeFunctionData({ abi: Token.abi, functionName: "mint", args: [alice, 500n] }),
      );
      yield* send(
        alice,
        token,
        encodeFunctionData({ abi: Token.abi, functionName: "approve", args: [vault, 500n] }),
      );
      assert.strictEqual(yield* maxDeposit(vault, bob), 100n);

      const deposit = call({ abi: Vault.abi, functionName: "deposit", args: [60n, bob] });
      const deposited = yield* send(alice, vault, deposit);
      // the asset moves in, shares are minted, and the vault says so
      assert.deepStrictEqual(
        events(Vault.abi, deposited).map(({ name }) => name),
        ["Transfer", "Transfer", "Deposit"],
      );
      assert.deepStrictEqual(events(Vault.abi, deposited)[2], {
        name: "Deposit",
        topics: 3,
        args: { sender: alice, owner: bob, assets: 60n, shares: 60n },
      });
      assert.strictEqual(yield* maxDeposit(vault, bob), 40n);

      assert.deepStrictEqual(
        yield* revert(Vault.abi, Eth.call({ from: alice, to: vault, data: deposit })),
        { name: "ERC4626ExceededMaxDeposit", args: [bob, 60n, 40n] },
      );

      const withdraw = (assets: bigint) =>
        call({ abi: Vault.abi, functionName: "withdraw", args: [assets, alice, bob] });
      assert.deepStrictEqual(
        yield* revert(Vault.abi, Eth.call({ from: bob, to: vault, data: withdraw(61n) })),
        { name: "ERC4626ExceededMaxWithdraw", args: [bob, 61n, 60n] },
      );
      const withdrawn = yield* send(bob, vault, withdraw(60n));
      assert.deepStrictEqual(events(Vault.abi, withdrawn)[2], {
        name: "Withdraw",
        topics: 4,
        args: { sender: bob, receiver: alice, owner: bob, assets: 60n, shares: 60n },
      });
      assert.strictEqual(yield* maxDeposit(vault, bob), 100n);
    }),
  );
});

anvil("fixtures: Nft", (it) => {
  const call = encodeFunctionData<typeof Nft.abi>;

  it.effect("moves a token with either safeTransferFrom, and emits three indexed fields", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const nft = yield* deploy(Nft);
      const token = yield* deploy(Token);
      yield* send(alice, nft, call({ abi: Nft.abi, functionName: "mint", args: [alice, 1n] }));
      const moved = yield* send(
        alice,
        nft,
        call({ abi: Nft.abi, functionName: "safeTransferFrom", args: [alice, bob, 1n] }),
      );
      assert.deepStrictEqual(events(Nft.abi, moved), [
        { name: "Transfer", topics: 4, args: { from: alice, to: bob, tokenId: 1n } },
      ]);
      assert.strictEqual(moved.logs[0]!.data, "0x");
      const back = call({
        abi: Nft.abi,
        functionName: "safeTransferFrom",
        args: [bob, alice, 1n, "0x1234"],
      });
      yield* send(bob, nft, back);

      const owner = call({ abi: Nft.abi, functionName: "ownerOf", args: [1n] });
      assert.strictEqual(
        decodeFunctionResult({
          abi: Nft.abi,
          functionName: "ownerOf",
          data: yield* Eth.call({ to: nft, data: owner }),
        }).toLowerCase(),
        alice,
      );
      assert.deepStrictEqual(
        yield* revert(
          Nft.abi,
          Eth.call({ to: nft, data: call({ abi: Nft.abi, functionName: "ownerOf", args: [2n] }) }),
        ),
        { name: "ERC721NonexistentToken", args: [2n] },
      );
      // a contract that is no receiver is refused
      const lost = call({
        abi: Nft.abi,
        functionName: "safeTransferFrom",
        args: [alice, token, 1n],
      });
      assert.deepStrictEqual(
        yield* revert(Nft.abi, Eth.call({ from: alice, to: nft, data: lost })),
        { name: "ERC721InvalidReceiver", args: [token] },
      );
    }),
  );
});

anvil("fixtures: Probe, and the batch code as its caller", (it) => {
  const call = encodeFunctionData<typeof Probe.abi>;
  /** Asks the probe something as `from`, which has the batch's code when `batching`. */
  const ask = (
    probe: Address.Address,
    from: Address.Address,
    data: Hex.Hex,
    functionName: "who" | "hook" | "poke" | "signed",
    batching = false,
  ) =>
    Effect.map(
      Eth.call(
        { from, to: probe, data },
        "latest",
        batching ? { [from]: { code: Batch.runtime } } : {},
      ),
      (data) => lowercase(decodeFunctionResult({ abi: Probe.abi as Abi, functionName, data })),
    );

  it.effect("says who calls, keeps what it is told, takes ether and fails on request", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const who = call({ abi: Probe.abi, functionName: "who" });
      assert.deepStrictEqual(yield* ask(probe, alice, who, "who"), [alice, alice]);

      const set = yield* send(
        alice,
        probe,
        call({ abi: Probe.abi, functionName: "set", args: [7n] }),
      );
      assert.deepStrictEqual(events(Probe.abi, set), [
        { name: "Set", topics: 2, args: { sender: alice, value: 7n } },
      ]);
      yield* send(alice, probe, call({ abi: Probe.abi, functionName: "pay" }), 5n);
      assert.strictEqual(yield* Eth.getBalance(probe, "latest"), 5n);
      assert.deepStrictEqual(
        yield* revert(
          Probe.abi,
          Eth.call({
            from: alice,
            to: probe,
            data: call({ abi: Probe.abi, functionName: "fail" }),
          }),
        ),
        { name: "Failed", args: [alice, 7n] },
      );
    }),
  );

  it.effect("finds an account with the batch's code answering as a wallet does", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const probe = yield* deploy(Probe);
      const hook = call({ abi: Probe.abi, functionName: "hook" });
      const poke = call({ abi: Probe.abi, functionName: "poke" });
      // an account without code answers nothing
      assert.deepStrictEqual(yield* ask(probe, alice, hook, "hook"), [false, false, false]);
      assert.deepStrictEqual(yield* ask(probe, alice, hook, "hook", true), [true, true, true]);
      assert.deepStrictEqual(yield* ask(probe, alice, poke, "poke", true), [true, "0x"]);

      const message = Hex.fromUtf8("hello");
      const digest = hashMessage({ raw: message });
      const signed = (signature: Hex.Hex) =>
        call({ abi: Probe.abi, functionName: "signed", args: [digest, signature] });
      const own = yield* Wallet.personalSign(message, alice);
      const other = yield* Wallet.personalSign(message, bob);
      assert.isTrue(yield* ask(probe, alice, signed(own), "signed", true));
      assert.isFalse(yield* ask(probe, alice, signed(other), "signed", true));
      assert.isFalse(yield* ask(probe, alice, signed("0x1234"), "signed", true));
      assert.isFalse(yield* ask(probe, alice, signed(own), "signed"));
    }),
  );
});
