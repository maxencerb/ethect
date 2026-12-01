import { assert } from "@effect/vitest";
import { Effect } from "effect";
import {
  Abi,
  type Address,
  Call,
  Erc20,
  Erc4626,
  Erc721,
  Ev,
  Signer,
  Tx,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import * as NftCode from "../fixtures/contracts/Nft.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { Alice } from "../signer/local/kit.ts";
import { CAP, quickly, sendNow, setup } from "../tx/kit.ts";

// The built-in contracts against compiled ones: the token and the vault of the fixtures, on a
// node. The two programs are the first of `guides/contracts` and of `guides/transactions`, as
// each reads with `Erc20` and `Erc4626` in place of the signatures the page parses.

// --- `guides/contracts`, `transfer.ts` ----------------------------------------------------------

const transfer = (TOKEN: Address.Address, TO: Address.Address) => {
  const token = Erc20.at(TOKEN);
  return Effect.gen(function* () {
    const me = yield* Signer.address;
    // A read: the call is the effect of reading it.
    const balance = yield* token.balanceOf(me);
    // A write: the call is plain data. `Tx.send` signs it, sends it and waits for its block.
    const receipt = yield* Tx.send(token.transfer(TO, balance / 2n));
    // The logs of the receipt, decoded with the event of the contract.
    const [transfer] = Ev.decode(Erc20.ev.Transfer, receipt.logs);
    return { balance, sent: transfer?.value, block: receipt.blockNumber };
  });
};

// --- `guides/transactions`, `deposit.ts` --------------------------------------------------------

// The standard, and the error this vault reverts with.
const Vault = Erc4626.extend(
  Abi.parse(["error ERC4626ExceededMaxDeposit(address receiver, uint256 assets, uint256 max)"]),
);

const deposit = (usdc: Address.Address, vault: Address.Address, amount: bigint) =>
  Effect.gen(function* () {
    const me = yield* Signer.address;
    // Two calls. Each is signed, sent, and waited for until it is in a block.
    const receipts = yield* Tx.send([
      Erc20.at(usdc).approve(vault, amount),
      Vault.at(vault).deposit(amount, me),
    ]);
    return receipts.map((receipt) => receipt.transactionHash);
  });

// --- what surrounds them ------------------------------------------------------------------------

anvil("the built-in contracts, on a node", (it) => {
  it.effect("Erc20 reads a compiled token as the contract defined by hand does", () =>
    Effect.gen(function* () {
      const { alice, token } = yield* setup;
      const usdc = Erc20.at(token.name().to!);
      const read = yield* Call.all({
        name: usdc.name(),
        symbol: usdc.symbol(),
        decimals: usdc.decimals(),
        totalSupply: usdc.totalSupply(),
        balance: usdc.balanceOf(alice),
        allowance: usdc.allowance(alice, alice),
      });
      const expected = yield* Call.all({
        name: token.name(),
        symbol: token.symbol(),
        decimals: token.decimals(),
        totalSupply: token.totalSupply(),
        balance: token.balanceOf(alice),
        allowance: token.allowance(alice, alice),
      });
      assert.deepStrictEqual(read, expected);
      assert.deepStrictEqual([read.balance, read.totalSupply, read.allowance], [1000n, 1000n, 0n]);
    }),
  );

  it.effect("transfer.ts: reads a balance, sends half of it, and decodes the transfer", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const result = yield* transfer(token.name().to!, bob);
      assert.deepStrictEqual([result.balance, result.sent], [1000n, 500n]);
      assert.strictEqual(result.block, yield* Eth.blockNumber());
      assert.strictEqual(yield* token.balanceOf(bob), 500n);
      assert.strictEqual(yield* token.balanceOf(alice), 500n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("deposit.ts: an approval and a deposit, and the vault is its share token", () =>
    Effect.gen(function* () {
      const { alice, token, vaultAt } = yield* setup;
      const usdc = token.name().to!;
      const vault = Erc4626.at(vaultAt);
      assert.strictEqual(yield* vault.asset(), usdc);
      assert.strictEqual(yield* vault.maxDeposit(alice), CAP);
      const hashes = yield* deposit(usdc, vaultAt, 40n);
      assert.lengthOf(hashes, 2);
      // the shares are an ERC-20: the functions of `Erc20`, on the vault
      const { shares, assets, supply, left } = yield* Call.all({
        shares: vault.balanceOf(alice),
        assets: vault.totalAssets(),
        supply: vault.totalSupply(),
        left: vault.maxDeposit(alice),
      });
      assert.deepStrictEqual([shares, assets, supply, left], [40n, 40n, 40n, CAP - 40n]);
      assert.strictEqual(yield* Erc20.at(usdc).balanceOf(vaultAt), 40n);
      // The vault of the fixtures has no `convertToAssets`: a function of the standard that a
      // contract does not have is a read that fails, with a revert that says nothing.
      const absent = yield* Effect.flip(vault.convertToAssets(shares));
      assert.strictEqual(absent._tag, "UnknownRevert");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the events of both standards decode the logs of a deposit", () =>
    Effect.gen(function* () {
      const { alice, token, vaultAt } = yield* setup;
      const usdc = token.name().to!;
      const receipts = yield* Tx.send([
        Erc20.at(usdc).approve(vaultAt, 40n),
        Erc4626.at(vaultAt).deposit(40n, alice),
      ]);
      const logs = receipts.flatMap((receipt) => receipt.logs);
      const [deposited, ...others] = Ev.decode(Erc4626.ev.Deposit, logs);
      assert.lengthOf(others, 0);
      // `owner`, as the EIP names who owns the shares
      assert.deepStrictEqual(
        [deposited?.sender, deposited?.owner, deposited?.assets, deposited?.shares],
        [alice, alice, 40n, 40n],
      );
      // the tokens that went to the vault, and the shares it minted: both are transfers
      const transfers = Ev.decode(Erc20.ev.Transfer, logs);
      assert.sameDeepMembers(
        transfers.map((moved) => [moved.log.address, moved.to, moved.value]),
        [
          [usdc, vaultAt, 40n],
          [vaultAt, alice, 40n],
        ],
      );
      const [approved] = Ev.decode(Erc20.ev.Approval, logs);
      assert.deepStrictEqual([approved?.owner, approved?.spender], [alice, vaultAt]);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("an error given to `extend` is the typed failure of a deposit above the cap", () =>
    Effect.gen(function* () {
      const { alice, token, vaultAt } = yield* setup;
      const usdc = token.name().to!;
      const before = yield* Eth.getTransactionCount(alice, "pending");
      const outcome = yield* deposit(usdc, vaultAt, CAP + 1n).pipe(
        Effect.map((hashes) => `Deposited in ${hashes.length} transactions`),
        Effect.catchReason("TxReverted", "ERC4626ExceededMaxDeposit", (reason) =>
          Effect.succeed(`The vault takes ${reason.max} more`),
        ),
      );
      assert.strictEqual(outcome, `The vault takes ${CAP} more`);
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), before);
      // the standard alone does not know the error of this vault
      const unknown = yield* Effect.flip(
        Tx.send([
          Erc20.at(usdc).approve(vaultAt, CAP + 1n),
          Erc4626.at(vaultAt).deposit(CAP + 1n, alice),
        ]),
      );
      assert.strictEqual(unknown._tag === "TxReverted" && unknown.reason._tag, "UnknownRevert");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("Erc721 moves a compiled token with either `safeTransferFrom`, and decodes it", () =>
    Effect.gen(function* () {
      const [alice, bob] = (yield* Eth.accounts()) as [Address.Address, Address.Address];
      const at = yield* deploy(NftCode);
      // the standard, what this token adds, and the error it reverts with
      const Nft = Erc721.extend(
        Abi.parse([
          "function mint(address to, uint256 tokenId)",
          "error ERC721NonexistentToken(uint256 tokenId)",
        ]),
      );
      const nft = Nft.at(at);
      for (const id of [1n, 2n, 3n]) yield* sendNow(alice, nft.mint(alice, id));
      assert.strictEqual(yield* nft.ownerOf(1n), alice);

      // three arguments, then four: one name for the two functions
      const moved = yield* Tx.send(nft.safeTransferFrom(alice, bob, 1n));
      const [transfer] = Ev.decode(Erc721.ev.Transfer, moved.logs);
      assert.deepStrictEqual([transfer?.from, transfer?.to, transfer?.tokenId], [alice, bob, 1n]);
      // the token id is in a topic: the same log is no transfer of an ERC-20
      assert.lengthOf(Ev.decode(Erc20.ev.Transfer, moved.logs), 0);
      yield* Tx.send(nft.safeTransferFrom(alice, bob, 2n, "0x1234"));
      const read = yield* Call.all({
        first: nft.ownerOf(1n),
        second: nft.ownerOf(2n),
        bob: nft.balanceOf(bob),
        alice: nft.balanceOf(alice),
      });
      assert.deepStrictEqual(read, { first: bob, second: bob, bob: 2n, alice: 1n });

      // the error given to `extend` is the failure of a function of the standard
      const missing = yield* Effect.flip(nft.ownerOf(9n));
      assert.instanceOf(missing, Nft.err.ERC721NonexistentToken);
      assert.strictEqual(missing.tokenId, 9n);
      // The EIP declares the transfer payable, and lets a token refuse to be paid: this one
      // does. A value is sent as the call says, and the token reverts.
      const paid = yield* Effect.flip(Tx.send(nft.transferFrom(alice, bob, 3n, { value: 1n })));
      assert.strictEqual(paid._tag, "TxReverted");
      assert.strictEqual(yield* nft.ownerOf(3n), alice);
    }).pipe(Effect.provide(Alice), quickly),
  );
});
