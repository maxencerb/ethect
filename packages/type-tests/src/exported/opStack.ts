/**
 * Deposits, withdrawals and fees, exported: the calls, their errors and the receipts they name
 * are of modules this file does not import.
 */
import { base } from "@ethect/core/chains";
import {
  Deposit,
  Fee,
  GasPriceOracle,
  MintableErc20,
  OptimismPortal,
  Withdrawal,
} from "@ethect/core/op-stack";
import { Schema } from "effect";
import { user } from "./given.js";

export const chain = base;
export const ether = Deposit.ether(base, { to: user, value: 1n });
export const token = Deposit.erc20(base, { token: user, remoteToken: user, to: user, amount: 1n });
export const of = (receipt: Parameters<typeof Deposit.of>[1]) => Deposit.of(base, receipt);
export const wait = (deposits: ReturnType<typeof of>) => Deposit.wait(deposits);
/** The options, whatever they hold: the errors are those of who calls. */
export const waitWith = <const Errors extends ReadonlyArray<new (value: any) => unknown>>(
  deposits: ReturnType<typeof of>,
  errors: Errors,
) => Deposit.wait(deposits, { errors });

export const moved = (receipt: Parameters<typeof Deposit.of>[1]) => Deposit.describe(base, receipt);
export const transactions = (receipt: Parameters<typeof Deposit.of>[1]) =>
  Deposit.transactions(base, receipt);
export const askAgain = (error: Deposit.Undelivered) => Deposit.retry(error);

export const start = Withdrawal.ether({ to: user, value: 1n });
export const startToken = Withdrawal.erc20({ token: user, to: user, amount: 1n });
export const status = (withdrawal: Withdrawal.Withdrawal) => Withdrawal.status(withdrawal);
export const changes = (withdrawal: Withdrawal.Withdrawal) => Withdrawal.changes(withdrawal);
export const statusFor = (withdrawal: Withdrawal.Withdrawal) =>
  Withdrawal.status(withdrawal, { submitter: user });
export const started = (receipt: Parameters<typeof Deposit.of>[1]) => Withdrawal.of(base, receipt);
export const delays = Withdrawal.delays(base);
export const movedBack = (withdrawal: Withdrawal.Withdrawal) => Withdrawal.describe(withdrawal);
export const askEthereumAgain = (undelivered: Withdrawal.Undelivered) =>
  Withdrawal.retry(undelivered);
export const prove = (withdrawal: Withdrawal.Withdrawal, game: Withdrawal.Game) =>
  Withdrawal.prove(withdrawal, [game]);
export const finalize = (withdrawal: Withdrawal.Withdrawal) =>
  Withdrawal.finalize(withdrawal, { submitter: user });
export const Row = Schema.Struct({ id: Schema.String, withdrawal: Withdrawal.schema });
export const withFields = <const Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.Struct({ ...fields, withdrawal: Withdrawal.schema });

export const estimate = Fee.estimate(ether, { from: user });
export const estimateAll = Fee.estimate([token, ether], { from: user });
export const estimateOf = <const Calls extends Parameters<typeof Fee.estimate>[0]>(calls: Calls) =>
  Fee.estimate(calls, { from: user });
export const paid = Fee.paid;

export const portal = OptimismPortal(base.opStack.portal);
export const paused = portal.paused();
export const oracle = GasPriceOracle;
export const l1Fee = GasPriceOracle.getL1Fee("0x12");
export const remoteToken = MintableErc20(user).remoteToken();
