import { Address, Amount, Erc20, type Hex } from "@ethect/core";
import { Account, DECIMALS, USDC, Vault, VAULT } from "./contracts.ts";
import type { Intent } from "./operation.ts";

const thousands = new Intl.NumberFormat("en", { maximumFractionDigits: DECIMALS });
/** An amount, as the page writes it. */
export const usdc = (amount: bigint) => `${thousands.format(Amount.format(amount, DECIMALS))} USDC`;

export const deposit = (account: Address.Address, amount: bigint): Intent => ({
  title: `Deposit ${usdc(amount)}`,
  doing: `Depositing ${usdc(amount)}`,
  done: `Deposited ${usdc(amount)}`,
  calls: [Erc20(USDC).approve(VAULT, amount), Vault(VAULT).deposit(amount, account)],
  spends: amount,
});

/** Takes an amount out of the vault, or all of it: a number of shares, whose worth moves. */
export const withdraw = (
  account: Address.Address,
  amount: bigint,
  all?: { readonly shares: bigint },
): Intent => ({
  title: `Withdraw ${all ? "everything" : usdc(amount)}`,
  doing: `Withdrawing ${all ? "everything" : usdc(amount)}`,
  done: `Withdrew ${all ? "everything" : usdc(amount)}`,
  calls: [
    all
      ? Vault(VAULT).redeem(all.shares, account, account)
      : Vault(VAULT).withdraw(amount, account, account),
  ],
  spends: 0n,
});

export const send = (to: Address.Address, amount: bigint): Intent => ({
  title: `Send ${usdc(amount)} to ${Address.checksum(to)}`,
  doing: `Sending ${usdc(amount)}`,
  done: `Sent ${usdc(amount)}`,
  calls: [Erc20(USDC).transfer(to, amount)],
  spends: amount,
});

/** Makes the passkey of another device an owner of the account. */
export const letIn = (account: Address.Address, name: string, publicKey: Hex.Hex): Intent => ({
  title: `Let ${name} in. It can then spend everything, on its own`,
  doing: `Letting ${name} in`,
  done: `${name} can use this account now. Go on there`,
  calls: [
    Account(account).addOwnerPublicKey(`0x${publicKey.slice(2, 66)}`, `0x${publicKey.slice(66)}`),
  ],
  spends: 0n,
});
