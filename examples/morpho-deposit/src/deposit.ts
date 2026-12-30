import { Effect } from "effect";
import { type Address, Amount, Erc20 } from "@ethect/core";
import { Vault } from "./contracts.ts";
import { sign, type Tell } from "./pending.ts";
import type { Position, VaultInfo } from "./vaults.ts";

/** Deposits, after an approval when the vault needs one. Gives what to tell the user. */
export const deposit = (vault: VaultInfo, amount: bigint, from: Address.Address, tell: Tell) =>
  Effect.gen(function* () {
    const token = Erc20(vault.asset);
    const amountText = `${Amount.format(amount, vault.decimals)} ${vault.symbol}`;
    const depositing = {
      // For a small or a new vault, go through a router that checks what the deposit gives at least.
      call: Vault(vault.address).deposit(amount, from),
      doing: `Depositing ${amountText} in ${vault.name}`,
      done: `Deposited ${amountText} in ${vault.name}`,
    };
    const approving = {
      doing: `Approving ${vault.symbol}`,
      done: `${vault.symbol} is approved. The deposit is left to sign`,
    };
    const allowance = yield* token.allowance(from, vault.address);
    const approve = { call: token.approve(vault.address, amount), ...approving };
    // A token like USDT refuses to change an allowance that is not zero.
    const reset = { call: token.approve(vault.address, 0n), ...approving };
    const approvals = allowance >= amount ? [] : allowance === 0n ? [approve] : [reset, approve];
    yield* sign([...approvals, depositing], from, tell);
    return depositing.done;
  });

/** Withdraws an amount, or everything. */
export const withdraw = (
  vault: VaultInfo,
  amount: bigint | "everything",
  { shares }: Position,
  from: Address.Address,
  tell: Tell,
) => {
  const contract = Vault(vault.address);
  const everything = amount === "everything";
  const amountText = everything
    ? amount
    : `${Amount.format(amount, vault.decimals)} ${vault.symbol}`;
  const withdrawing = {
    // Everything is a number of shares: their worth moves with each block.
    call: everything ? contract.redeem(shares, from, from) : contract.withdraw(amount, from, from),
    doing: `Withdrawing ${amountText} from ${vault.name}`,
    done: `Withdrew ${amountText} from ${vault.name}`,
  };
  return Effect.as(sign([withdrawing], from, tell), withdrawing.done);
};
