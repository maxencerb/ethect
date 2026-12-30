import { assert } from "@effect/vitest";
import { Effect } from "effect";
import {
  Abi,
  type Address,
  Call,
  Contract,
  Erc20,
  Erc165,
  Erc4626,
  Erc6909,
  Erc721,
  Ev,
  Signer,
  Tx,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Token } from "../contract/definitions.ts";
import * as ClaimsCode from "../fixtures/contracts/Claims.ts";
import * as NftCode from "../fixtures/contracts/Nft.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { Alice } from "../signer/local/kit.ts";
import { CAP, quickly, sendNow, setup } from "../tx/kit.ts";

// The standards against compiled contracts: the token and the vault of the fixtures, on a node.
// Two programs a reader writes first, with `Erc20` and `Erc4626`: a transfer, then an approval and a
// deposit.

// --- a transfer ---------------------------------------------------------------------------------

const transfer = (TOKEN: Address.Address, TO: Address.Address) =>
  Effect.gen(function* () {
    const me = yield* Signer.address;
    // A read: the function of the standard, at the address of the token, run as an effect.
    const balance = yield* Erc20(TOKEN).balanceOf(me);
    // A write: the same, sent. `Tx.send` signs it, sends it and waits for its block.
    const receipt = yield* Tx.send({ to: TOKEN, data: Erc20.transfer(TO, balance / 2n) });
    // The logs of the receipt, decoded with the event of the standard.
    const [transfer] = Ev.decode(Erc20.Transfer, receipt.logs);
    return { balance, sent: transfer?.value, block: receipt.blockNumber };
  });

// --- a deposit ----------------------------------------------------------------------------------

// The standard, and the error this vault reverts with.
const Vault = Contract.extend(
  Erc4626,
  Abi.parse(["error ERC4626ExceededMaxDeposit(address receiver, uint256 assets, uint256 max)"]),
);

const deposit = (usdc: Address.Address, vault: Address.Address, amount: bigint) =>
  Effect.gen(function* () {
    const me = yield* Signer.address;
    // Two calls. Each is signed, sent, and waited for until it is in a block.
    const receipts = yield* Tx.send([
      { to: usdc, data: Erc20.approve(vault, amount) },
      { to: vault, data: Vault.deposit(amount, me) },
    ]);
    return receipts.map((receipt) => receipt.transactionHash);
  });

// --- what surrounds them ------------------------------------------------------------------------

anvil("the standards, on a node", (it) => {
  it.effect("Erc20 reads a compiled token as the contract defined by hand does", () =>
    Effect.gen(function* () {
      const { alice, token } = yield* setup;
      const read = yield* Call.all({
        name: { to: token, data: Erc20.name() },
        symbol: { to: token, data: Erc20.symbol() },
        decimals: { to: token, data: Erc20.decimals() },
        totalSupply: { to: token, data: Erc20.totalSupply() },
        balance: { to: token, data: Erc20.balanceOf(alice) },
        allowance: { to: token, data: Erc20.allowance(alice, alice) },
      });
      const expected = yield* Call.all({
        name: { to: token, data: Token.name() },
        symbol: { to: token, data: Token.symbol() },
        decimals: { to: token, data: Token.decimals() },
        totalSupply: { to: token, data: Token.totalSupply() },
        balance: { to: token, data: Token.balanceOf(alice) },
        allowance: { to: token, data: Token.allowance(alice, alice) },
      });
      assert.deepStrictEqual(read, expected);
      assert.deepStrictEqual([read.balance, read.totalSupply, read.allowance], [1000n, 1000n, 0n]);
    }),
  );

  it.effect("a transfer: reads a balance, sends half of it, and decodes the transfer", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const result = yield* transfer(token, bob);
      assert.deepStrictEqual([result.balance, result.sent], [1000n, 500n]);
      assert.strictEqual(result.block, yield* Eth.blockNumber());
      const balances = yield* Call.all([
        { to: token, data: Erc20.balanceOf(bob) },
        { to: token, data: Erc20.balanceOf(alice) },
      ]);
      assert.deepStrictEqual(balances, [500n, 500n]);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a deposit: an approval and a deposit, and the vault is its share token", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      assert.strictEqual(yield* Erc4626(vault).asset(), token);
      assert.strictEqual(yield* Erc4626(vault).maxDeposit(alice), CAP);
      const hashes = yield* deposit(token, vault, 40n);
      assert.lengthOf(hashes, 2);
      // the shares are an ERC-20: the functions of `Erc20`, at the address of the vault
      const { shares, assets, supply, left } = yield* Call.all({
        shares: { to: vault, data: Erc20.balanceOf(alice) },
        assets: { to: vault, data: Erc4626.totalAssets() },
        supply: { to: vault, data: Erc4626.totalSupply() },
        left: { to: vault, data: Erc4626.maxDeposit(alice) },
      });
      assert.deepStrictEqual([shares, assets, supply, left], [40n, 40n, 40n, CAP - 40n]);
      assert.strictEqual(yield* Erc20(token).balanceOf(vault), 40n);
      // The vault of the fixtures has no `convertToAssets`: a function of the standard that a
      // contract does not have is a read that fails, with a revert that says nothing.
      const absent = yield* Effect.flip(Erc4626(vault).convertToAssets(shares));
      assert.strictEqual(absent._tag, "RevertUnknown");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the events of both standards decode the logs of a deposit", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const receipts = yield* Tx.send([
        { to: token, data: Erc20.approve(vault, 40n) },
        { to: vault, data: Erc4626.deposit(40n, alice) },
      ]);
      const logs = receipts.flatMap((receipt) => receipt.logs);
      const [deposited, ...others] = Ev.decode(Erc4626.Deposit, logs);
      assert.lengthOf(others, 0);
      // `owner`, as the EIP names who owns the shares
      assert.deepStrictEqual(
        [deposited?.sender, deposited?.owner, deposited?.assets, deposited?.shares],
        [alice, alice, 40n, 40n],
      );
      // the tokens that went to the vault, and the shares it minted: both are transfers
      const transfers = Ev.decode(Erc20.Transfer, logs);
      assert.sameDeepMembers(
        transfers.map((moved) => [moved.log.address, moved.to, moved.value]),
        [
          [token, vault, 40n],
          [vault, alice, 40n],
        ],
      );
      const [approved] = Ev.decode(Erc20.Approval, logs);
      assert.deepStrictEqual([approved?.owner, approved?.spender], [alice, vault]);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect(
    "an error given to `Contract.extend` is the typed failure of a deposit above the cap",
    () =>
      Effect.gen(function* () {
        const { alice, token, vault } = yield* setup;
        const before = yield* Eth.getTransactionCount(alice, "pending");
        const outcome = yield* deposit(token, vault, CAP + 1n).pipe(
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
            { to: token, data: Erc20.approve(vault, CAP + 1n) },
            { to: vault, data: Erc4626.deposit(CAP + 1n, alice) },
          ]),
        );
        assert.strictEqual(unknown._tag === "TxReverted" && unknown.reason._tag, "RevertUnknown");
      }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("an error given to `Contract.extend` of Erc20 is the failure of every function", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const Usdc = Contract.extend(
        Erc20,
        Abi.parse([
          "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
          "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
        ]),
      );
      // a function of the standard, sent: it reverts with the error of the token
      const outcome = yield* Tx.send({ to: token, data: Usdc.transfer(bob, 1001n) }).pipe(
        Effect.map(() => "sent"),
        Effect.catchReason("TxReverted", "ERC20InsufficientBalance", (reason) =>
          Effect.succeed([reason.sender, reason.balance, reason.needed]),
        ),
      );
      assert.deepStrictEqual(outcome, [alice, 1000n, 1001n]);
      // another function, simulated: it reverts with the other
      const simulated = yield* Effect.flip(
        Tx.simulate([{ to: token, data: Usdc.transferFrom(alice, bob, 1n) }]),
      );
      assert.strictEqual(
        simulated._tag === "TxReverted" && simulated.reason._tag,
        "ERC20InsufficientAllowance",
      );
      // a read of the extended contract reads as the standard's
      assert.strictEqual(yield* Usdc(token).balanceOf(alice), 1000n);
      // and the standard alone does not know the error
      const unknown = yield* Effect.flip(Tx.send({ to: token, data: Erc20.transfer(bob, 1001n) }));
      assert.strictEqual(unknown._tag === "TxReverted" && unknown.reason._tag, "RevertUnknown");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("Erc721 moves a compiled token with either `safeTransferFrom`, and decodes it", () =>
    Effect.gen(function* () {
      const [alice, bob] = (yield* Eth.accounts()) as [Address.Address, Address.Address];
      const at = yield* deploy(NftCode);
      // the standard, what this token adds, and the error it reverts with
      const Nft = Contract.extend(
        Erc721,
        Abi.parse([
          "function mint(address to, uint256 tokenId)",
          "error ERC721NonexistentToken(uint256 tokenId)",
        ]),
      );
      for (const id of [1n, 2n, 3n]) yield* sendNow(alice, { to: at, data: Nft.mint(alice, id) });
      assert.strictEqual(yield* Nft(at).ownerOf(1n), alice);

      // three arguments, then four: one name for the two functions
      const moved = yield* Tx.send({ to: at, data: Nft.safeTransferFrom(alice, bob, 1n) });
      const [transfer] = Ev.decode(Erc721.Transfer, moved.logs);
      assert.deepStrictEqual([transfer?.from, transfer?.to, transfer?.tokenId], [alice, bob, 1n]);
      // the token id is in a topic: the same log is no transfer of an ERC-20
      assert.lengthOf(Ev.decode(Erc20.Transfer, moved.logs), 0);
      const withData = yield* Tx.send({
        to: at,
        data: Nft.safeTransferFrom(alice, bob, 2n, "0x1234"),
      });
      // each transaction called the one its arguments picked
      const inputs = yield* Effect.forEach([moved, withData], ({ transactionHash }) =>
        Effect.map(Eth.getTransactionByHash(transactionHash), (sent) => sent!.input!.slice(0, 10)),
      );
      assert.deepStrictEqual(inputs, [
        Erc721["safeTransferFrom(address,address,uint256)"].selector,
        Erc721["safeTransferFrom(address,address,uint256,bytes)"].selector,
      ]);
      const read = yield* Call.all({
        first: { to: at, data: Nft.ownerOf(1n) },
        second: { to: at, data: Nft.ownerOf(2n) },
        bob: { to: at, data: Nft.balanceOf(bob) },
        alice: { to: at, data: Nft.balanceOf(alice) },
      });
      assert.deepStrictEqual(read, { first: bob, second: bob, bob: 2n, alice: 1n });

      // an approval, and the event and the read that say it
      const approved = yield* Tx.send({ to: at, data: Nft.approve(bob, 3n) });
      const [approval] = Ev.decode(Erc721.Approval, approved.logs);
      assert.deepStrictEqual(
        [approval?.owner, approval?.approved, approval?.tokenId],
        [alice, bob, 3n],
      );
      assert.strictEqual(yield* Erc721(at).getApproved(3n), bob);

      // the error given to `Contract.extend` is the failure of a function of the standard
      const missing = yield* Effect.flip(Nft(at).ownerOf(9n));
      assert.instanceOf(missing, Nft.ERC721NonexistentToken);
      assert.strictEqual(missing.tokenId, 9n);
      // The EIP declares the transfer payable, and lets a token refuse to be paid: this one
      // does. A value is sent as the call says, and the token reverts.
      const paid = yield* Effect.flip(
        Tx.send({ to: at, data: Nft.transferFrom(alice, bob, 3n), value: 1n }),
      );
      assert.strictEqual(paid._tag, "TxReverted");
      assert.strictEqual(yield* Nft(at).ownerOf(3n), alice);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("Erc6909 moves tokens by id, with an allowance for one id and as an operator", () =>
    Effect.gen(function* () {
      const [alice, bob] = (yield* Eth.accounts()) as [Address.Address, Address.Address];
      const at = yield* deploy(ClaimsCode);
      // the standard, what this contract adds, and the errors it reverts with
      const Claims = Contract.extend(
        Erc6909,
        Abi.parse([
          "function mint(address receiver, uint256 id, uint256 amount, uint8 places)",
          "error InsufficientBalance(address owner, uint256 id)",
          "error InsufficientPermission(address spender, uint256 id)",
        ]),
      );
      const claims = Claims(at);
      yield* sendNow(bob, claims.mint(bob, 1n, 100n, 6));
      yield* sendNow(bob, claims.mint(bob, 2n, 100n, 18));
      assert.isTrue(yield* Erc165.supports(at, "0x0f632fb3"));
      assert.isFalse(yield* Erc165.supports(at, "0xd9b67a26"));
      // each id has its decimals
      assert.deepStrictEqual(yield* Call.all([claims.decimals(1n), claims.decimals(2n)]), [6, 18]);

      // Alice may move 30 of the id 1, and nothing of the id 2
      const approved = yield* sendNow(bob, claims.approve(alice, 1n, 30n));
      const [approval] = Ev.decode(Erc6909.Approval, approved.logs);
      assert.deepStrictEqual(
        [approval?.owner, approval?.spender, approval?.id, approval?.amount],
        [bob, alice, 1n, 30n],
      );
      const other = yield* Effect.flip(Tx.send(claims.transferFrom(bob, alice, 2n, 1n)));
      assert.strictEqual(
        other._tag === "TxReverted" && other.reason._tag,
        "InsufficientPermission",
      );
      const moved = yield* Tx.send(claims.transferFrom(bob, alice, 1n, 10n));
      const [transfer] = Ev.decode(Erc6909.Transfer, moved.logs);
      assert.deepStrictEqual(
        [transfer?.caller, transfer?.sender, transfer?.receiver, transfer?.id, transfer?.amount],
        [alice, bob, alice, 1n, 10n],
      );
      // the id is in a topic and the caller in the data: it is no transfer of an ERC-20
      assert.lengthOf(Ev.decode(Erc20.Transfer, moved.logs), 0);
      assert.strictEqual(yield* claims.allowance(bob, alice, 1n), 20n);

      // as an operator, any id, and the allowance stays
      const set = yield* sendNow(bob, claims.setOperator(alice, true));
      const [operator] = Ev.decode(Erc6909.OperatorSet, set.logs);
      assert.deepStrictEqual(
        [operator?.owner, operator?.spender, operator?.approved],
        [bob, alice, true],
      );
      assert.isTrue(yield* claims.isOperator(bob, alice));
      yield* Tx.send([
        claims.transferFrom(bob, alice, 1n, 5n),
        claims.transferFrom(bob, alice, 2n, 7n),
      ]);
      yield* Tx.send(claims.transfer(bob, 2n, 3n));
      const read = yield* Call.all({
        one: claims.balanceOf(alice, 1n),
        two: claims.balanceOf(alice, 2n),
        left: claims.allowance(bob, alice, 1n),
        supply: claims.totalSupply(2n),
      });
      assert.deepStrictEqual(read, { one: 15n, two: 4n, left: 20n, supply: 100n });
      const over = yield* Effect.flip(Tx.simulate([claims.transfer(bob, 1n, 16n)]));
      assert.strictEqual(over._tag === "TxReverted" && over.reason._tag, "InsufficientBalance");
    }).pipe(Effect.provide(Alice), quickly),
  );
});
