/** A program of bridges alone: it imports `@ethect/core/op-stack`, and never `@ethect/core`. */
import {
  Deposit,
  Fee,
  GasPriceOracle,
  MintableErc20,
  OptimismPortal,
  Withdrawal,
} from "@ethect/core/op-stack";
import { Schema } from "effect";

export const ether = Deposit.ether;
export const depositsOf = (
  chain: Parameters<typeof Deposit.of>[0],
  receipt: Parameters<typeof Deposit.of>[1],
) => Deposit.of(chain, receipt);
export const arrived = (deposits: ReturnType<typeof depositsOf>) => Deposit.wait(deposits);
export const movedBy = (...args: Parameters<typeof Deposit.describe>) => Deposit.describe(...args);
export const askAgain = (error: Deposit.Undelivered) => Deposit.retry(error);
export const status = (withdrawal: Withdrawal.Withdrawal) => Withdrawal.status(withdrawal);
export const prove = (withdrawal: Withdrawal.Withdrawal, game: Withdrawal.Game) =>
  Withdrawal.prove(withdrawal, [game]);
export const finalize = (withdrawal: Withdrawal.Withdrawal, proof: Withdrawal.Proof) =>
  Withdrawal.finalize(withdrawal, proof);
export const Row = Schema.Struct({ id: Schema.String, withdrawal: Withdrawal.schema });
export const estimateOf = <const Calls extends Parameters<typeof Fee.estimate>[0]>(
  calls: Calls,
  from: Parameters<typeof MintableErc20>[0],
) => Fee.estimate(calls, { from });
export const portalAt = (address: Parameters<typeof OptimismPortal>[0]) => OptimismPortal(address);
export const l1Fee = GasPriceOracle.getL1Fee("0x12");
