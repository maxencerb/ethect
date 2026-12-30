import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, type Call, Deploy, Erc4626, Fn, Signer, Tx } from "../../src/index.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import * as VaultCode from "../fixtures/contracts/Vault.ts";
import { anvil } from "../harness/anvil.ts";
import { programs } from "../harness/page.ts";
import { asked } from "./ethect.ts";

// The files of `guides/what-wallets-do`, taken from the page, with a wallet that answers as each of
// those it names. What the page says that no test wallet replays is known from the extensions alone.

type Calls = ReadonlyArray<Call.Call<unknown, unknown>>;
type Sends<A> = Effect.Effect<
  A,
  { readonly _tag: string },
  Signer.Signer | Signer.Sender | Call.Reader
>;

const [alice] = TestSigner.accounts;
const deployToken = Deploy.parse(["constructor()"], TokenCode.creation);
const deployVault = Deploy.parse(["constructor(address asset, uint256 cap)"], VaultCode.creation);
const mint = Fn.parse("function mint(address to, uint256 value)");

anvil("guides/what-wallets-do", (it) => {
  it.effect("deposit asks Rabby twice, and send finds what reverts before the wallet opens", () =>
    Effect.gen(function* () {
      const { approveAndDeposit, deposit, send } = yield* programs<{
        readonly approveAndDeposit: (
          usdc: Address.Address,
          vault: Address.Address,
          amount: bigint,
          owner: Address.Address,
        ) => Calls;
        readonly deposit: (calls: Calls) => Sends<void>;
        readonly send: (calls: Calls, from: Address.Address) => Sends<unknown>;
      }>("guides/what-wallets-do", ["calls.ts", "deposit.ts", "send.ts"]);
      const own = Effect.provide(TestSigner.layer({ unattended: true }));
      const deployed = Effect.flatMap(Deploy.deployed);
      const token = yield* deployToken().pipe(Tx.send, deployed, own);
      const vault = yield* deployVault(token, 1_000n).pipe(Tx.send, deployed, own);
      yield* Tx.send({ to: token, data: mint(alice, 1_000n) }).pipe(own);

      const { metamask, rabby } = TestWallet.profiles;
      for (const [like, method, signatures] of [
        [{ ...metamask, eip7702: [31337] }, "wallet_sendCalls", 1],
        [rabby, "eth_sendTransaction", 2],
      ] as const) {
        const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, like });
        const signer = Effect.provide(Signer.wallet(wallet.provider));
        const before = yield* Erc4626(vault).balanceOf(alice);
        yield* deposit(approveAndDeposit(token, vault, 5n, alice)).pipe(signer);
        assert.strictEqual(yield* Erc4626(vault).balanceOf(alice), before + 5n);
        const sent = yield* asked(wallet);
        assert.strictEqual(sent.filter((one) => one === method).length, signatures);

        const tooMuch = approveAndDeposit(token, vault, 5_000n, alice);
        const error = yield* Effect.flip(send(tooMuch, alice)).pipe(signer);
        assert.strictEqual(error._tag, "TxReverted");
        const after = (yield* asked(wallet)).slice(sent.length);
        assert.isFalse(after.includes("wallet_sendCalls") || after.includes("eth_sendTransaction"));
      }
    }),
  );
});
