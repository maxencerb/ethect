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
export const status = (withdrawal: Withdrawal.Withdrawal) => Withdrawal.status(withdrawal);
export const prove = (withdrawal: Withdrawal.Withdrawal, game: Withdrawal.Game) =>
  Withdrawal.prove(withdrawal, [game]);
export const finalize = (withdrawal: Withdrawal.Withdrawal, proof: Withdrawal.Proof) =>
  Withdrawal.finalize(withdrawal, proof);
export const Row = Schema.Struct({ id: Schema.String, withdrawal: Withdrawal.schema });
export const estimateOf = <A, E, F>(
  call: Parameters<typeof Fee.estimate<A, E, F>>[0],
  from: Parameters<typeof MintableErc20>[0],
) => Fee.estimate(call, { from });
export const portalAt = (address: Parameters<typeof OptimismPortal>[0]) => OptimismPortal(address);
export const l1Fee = GasPriceOracle.getL1Fee("0x12");
