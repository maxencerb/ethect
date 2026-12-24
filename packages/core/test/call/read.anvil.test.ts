import { assert, expectTypeOf } from "@effect/vitest";
import { Effect, Option } from "effect";
import { encodeFunctionData, encodeFunctionResult } from "viem";
import { Address, Call, Erc20, Err, Ev, type Hex, type Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import {
  Deposit,
  ExceededMaxDeposit,
  Failed,
  Nft,
  Probe,
  Token,
  Transfer,
  Vault,
} from "../contract/definitions.ts";
import { fieldsOf } from "../contract/logs.ts";
import * as CompiledNft from "../fixtures/contracts/Nft.ts";
import * as CompiledProbe from "../fixtures/contracts/Probe.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import * as CompiledVault from "../fixtures/contracts/Vault.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";

/** The first two accounts of the node. */
const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

/** Sends a call as a transaction from `from`, and waits for its receipt. */
const send = (from: Address.Address, call: Call.Call<unknown, unknown>) =>
  Effect.flatMap(Call.encode(call), ({ to, data, value }) =>
    Eth.sendTransactionSync({ from, ...(to && { to }), data, value }),
  );

anvil("a read on a node", (it) => {
  it.effect("reads a view at an address: what its function returns", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const token = yield* deploy(CompiledToken);
      yield* send(alice, { to: token, data: Token.mint(alice, 10n) });
      yield* send(alice, { to: token, data: Token.transfer(bob, 4n) });
      assert.strictEqual(yield* Token(token).balanceOf(alice), 6n);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      assert.strictEqual(yield* Token(token).name(), "Test Token");
      assert.strictEqual(yield* Token(token).decimals(), 18);
      assert.strictEqual(yield* Token(token).totalSupply(), 10n);
      // the definition of a standard reads the same
      assert.strictEqual(yield* Erc20(token).balanceOf(alice), 6n);
    }),
  );

  it.effect("keeps an answer its rule keeps: decimals read twice is one request", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const token = yield* deploy(CompiledToken);
      yield* send(alice, { to: token, data: Token.mint(alice, 10n) });
      const counting = Counting.make();
      // one transport for both reads: an unshared memory is the transport's own
      const [first, second] = yield* Effect.flatMap(Erc20(token).decimals(), (first) =>
        Effect.map(Erc20(token).decimals(), (second) => [first, second] as const),
      ).pipe(counting.provide);
      assert.strictEqual(first, 18);
      assert.strictEqual(second, 18);
      assert.strictEqual(counting.count("eth_call"), 1);
    }),
  );

  it.effect("reads raw bytes at an address: the bytes as they are returned", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const token = yield* deploy(CompiledToken);
      yield* send(alice, { to: token, data: Token.mint(alice, 10n) });
      const data = encodeFunctionData({
        abi: CompiledToken.abi,
        functionName: "balanceOf",
        args: [alice],
      });
      const read = Call.raw({ to: token, data });
      expectTypeOf(read).toEqualTypeOf<Call.RawRead>();
      expectTypeOf(read).toExtend<
        Effect.Effect<Hex.Hex, Call.Error, Transport.Transport | Call.Reader>
      >();
      assert.strictEqual(
        yield* read,
        encodeFunctionResult({ abi: CompiledToken.abi, functionName: "balanceOf", result: 10n }),
      );
      // at an address with no code, nothing: raw bytes are not decoded, so nothing fails
      assert.strictEqual(yield* Call.raw({ to: alice, data }), "0x");
    }),
  );

  it.effect("sends one eth_call per read, with the calldata of the call", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const address = yield* deploy(CompiledToken);
      const counting = Counting.make();
      const call = Token(address).balanceOf(alice);
      yield* Effect.all([call, call, call.pipe(Call.block("latest"))]).pipe(counting.provide);
      const { data } = yield* Call.encode(call);
      assert.deepStrictEqual(
        counting.requests,
        Array.from({ length: 3 }, () => ({
          method: "eth_call",
          params: [{ to: Address.checksum(address), data }, "latest"],
        })),
      );
    }),
  );

  it.effect("fails with the custom error a view reverts with, caught by its tag", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const nft = yield* deploy(CompiledNft);
      yield* send(alice, { to: nft, data: Nft.mint(alice, 1n) });
      const ownerOf = (tokenId: bigint) =>
        Nft(nft)
          .ownerOf(tokenId)
          .pipe(
            Effect.map(Option.some),
            Effect.catchTag("ERC721NonexistentToken", () =>
              Effect.succeed(Option.none<Address.Address>()),
            ),
          );
      assert.deepStrictEqual(yield* ownerOf(1n), Option.some(alice));
      assert.deepStrictEqual(yield* ownerOf(42n), Option.none());
      const failure = yield* Effect.flip(Nft(nft).ownerOf(42n));
      assert.strictEqual(failure._tag, "ERC721NonexistentToken");
      assert.strictEqual(
        failure.message,
        `ownerOf(42) at ${nft} reverted: ERC721NonexistentToken(tokenId: 42)`,
      );
    }),
  );

  it.effect("reads at a past block, piped on a read and on a whole program", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const token = yield* deploy(CompiledToken);
      const minted = yield* send(alice, { to: token, data: Token.mint(alice, 10n) });
      yield* send(alice, { to: token, data: Token.mint(alice, 5n) });
      const before = minted.blockNumber - 1n;
      const balance = Token(token).balanceOf(alice);
      assert.strictEqual(yield* balance, 15n);
      assert.strictEqual(yield* balance.pipe(Call.block(minted.blockNumber)), 10n);
      assert.strictEqual(yield* balance.pipe(Call.block(before)), 0n);
      const snapshot = Effect.all([balance, Token(token).totalSupply()]);
      assert.deepStrictEqual(yield* snapshot.pipe(Call.block(minted.blockNumber)), [10n, 10n]);
      assert.deepStrictEqual(yield* snapshot.pipe(Call.block({ blockHash: minted.blockHash })), [
        10n,
        10n,
      ]);
    }),
  );

  it.effect("reads as the sender piped on it", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const probe = yield* deploy(CompiledProbe);
      assert.deepStrictEqual(yield* Probe(probe).who().pipe(Call.from(bob)), {
        sender: bob,
        origin: bob,
      });
      // the error holds the sender: a revert is decoded for a read with options piped too
      yield* send(alice, { to: probe, data: Probe.set(7n) });
      const failure = yield* Effect.flip(Probe(probe).fail().pipe(Call.from(bob)));
      assert.instanceOf(failure, Failed);
      assert.deepStrictEqual(fieldsOf(failure), { _tag: "Failed", sender: bob, value: 7n });
    }),
  );

  it.effect("reads over a state that is not on the chain", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const address = yield* deploy(CompiledProbe);
      const value = Probe(address).value();
      yield* send(alice, { to: address, data: Probe.set(7n) });
      // `value` is the first slot of the contract
      const overridden = yield* value.pipe(
        Call.stateOverride({ [address]: { stateDiff: { "0x0": "0x2a" } } }),
      );
      assert.strictEqual(overridden, 42n);
      assert.strictEqual(yield* value, 7n);
      // code placed at an address that has none
      const nowhere = "0x00000000000000000000000000000000000000aa" as Address.Address;
      const placed = yield* Probe(nowhere)
        .value()
        .pipe(Call.stateOverride({ [nowhere]: { code: CompiledProbe.runtime } }));
      assert.strictEqual(placed, 0n);
    }),
  );

  it.effect("fails with an AbiError at an address that has no code", () =>
    Effect.gen(function* () {
      const { bob } = yield* users;
      const failure = yield* Effect.flip(Token(bob).balanceOf(bob));
      assert.strictEqual(failure._tag, "AbiError");
      assert.strictEqual(
        failure.message,
        `balanceOf: it returned no data: there may be no contract at ${bob}, or the one there does not return what the ABI says`,
      );
    }),
  );

  it.effect("decodes the events of a receipt, in the order of its logs", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const token = yield* deploy(CompiledToken);
      const vault = yield* deploy(CompiledVault, token, 100n);
      yield* send(alice, { to: token, data: Token.mint(alice, 500n) });
      yield* send(alice, { to: token, data: Token.approve(vault, 500n) });
      const receipt = yield* send(alice, { to: vault, data: Vault.deposit(60n, bob) });
      // the assets move to the vault, the shares are minted, then the deposit is said
      const events = Ev.decode([Transfer, Deposit], receipt.logs);
      assert.deepStrictEqual(
        events.map((event) => [event._tag, event.log.address, event.log.logIndex]),
        [
          ["Transfer", token, 0],
          ["Transfer", vault, 1],
          ["Deposit", vault, 2],
        ],
      );
      const { deposits, transfers } = Ev.decode(
        { deposits: Deposit, transfers: Transfer },
        receipt.logs,
      );
      assert.deepStrictEqual(fieldsOf(deposits[0]!), {
        _tag: "Deposit",
        sender: alice,
        owner: bob,
        assets: 60n,
        shares: 60n,
        log: { ...receipt.logs[2]!, removed: false },
      });
      assert.deepStrictEqual(
        transfers.map((event) => [event.from, event.to, event.value]),
        [
          [alice, vault, 60n],
          ["0x0000000000000000000000000000000000000000", bob, 60n],
        ],
      );
      assert.strictEqual(deposits[0]?.log.blockNumber, receipt.blockNumber);
      assert.strictEqual(deposits[0]?.log.transactionHash, receipt.transactionHash);
      // and what the vault now says is what was deposited
      assert.strictEqual(yield* Vault(vault).totalAssets(), 60n);
      assert.strictEqual(yield* Vault(vault).maxDeposit(bob), 40n);
    }),
  );

  it.effect("decodes the revert data of a write with the errors of its call", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const token = yield* deploy(CompiledToken);
      const vault = yield* deploy(CompiledVault, token, 100n);
      const deposit = { to: vault, data: Vault.deposit(500n, bob) };
      const { to, data } = yield* Call.encode(deposit);
      const reverted = yield* Effect.flip(Eth.call({ from: alice, to: to!, data }));
      assert.strictEqual(reverted._tag, "RpcError");
      const reason = reverted._tag === "RpcError" ? reverted.reason : undefined;
      assert.strictEqual(reason?._tag, "ExecutionReverted");
      const error = Err.decode(
        Err.of([deposit]),
        reason?._tag === "ExecutionReverted" ? reason.data! : "0x",
      );
      assert.instanceOf(error, ExceededMaxDeposit);
      assert.deepStrictEqual(fieldsOf(error), {
        _tag: "ERC4626ExceededMaxDeposit",
        receiver: bob,
        assets: 500n,
        max: 100n,
      });
    }),
  );
});
