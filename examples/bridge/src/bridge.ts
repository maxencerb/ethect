import { Data, type Duration, Effect } from "effect";
import { type Address, Call, type Chain, Connection, Erc20, Transport, Tx } from "@ethect/core";
import { Deposit, Fee, MintableErc20, Withdrawal } from "@ethect/core/op-stack";
import { Eth } from "@ethect/core/rpc";
import { ethereum, GAS, l2 } from "./chains.ts";
import type { Failure, PortalError } from "./errors.ts";
import { show, showFee, type Token } from "./tokens.ts";
import { keep, newId, remove, type Transfer } from "./transfers.ts";

export type Direction = Transfer["direction"];

export const fromOf = (direction: Direction): Chain.Chain =>
  direction === "deposit" ? ethereum : l2;
export const toOf = (direction: Direction): Chain.Chain =>
  direction === "deposit" ? l2 : ethereum;
export const symbolOn = (token: Token, chain: Chain.Any) =>
  chain.id === l2.id ? token.l2Symbol : token.symbol;

/** What the page does not send, and why. */
export class Refused extends Data.TaggedError("Refused")<{ readonly message: string }> {}
const refuse = (message: string) => new Refused({ message });

/** What an account holds of a token on the chain this runs on, and its ether. */
export const holdings = (account: Address.Address, contract: Address.Address | undefined) =>
  Effect.map(
    Call.all({
      ether: Call.balance(account),
      units: contract ? Erc20(contract).balanceOf(account) : Call.balance(account),
    }),
    ({ ether, units }) => ({ ether, units }),
  );

/** A key can sign on both chains. The account of a contract may be nobody's on the other one. */
const onlyKeys = (account: Address.Address) =>
  Effect.gen(function* () {
    const code = yield* Eth.getCode(account);
    // An account that delegates (EIP-7702) still has its key.
    if (code === "0x" || code.startsWith("0xef0100")) return;
    return yield* refuse(
      "Your account is a contract. It may not be yours on the other chain, and what is sent there would be lost",
    );
  });

export const enough = (need: bigint, ether: bigint, chain: Chain.Any) =>
  ether >= need
    ? Effect.void
    : refuse(`You need ${showFee(need)} on ${chain.name}, and have ${showFee(ether)}`);

/** What a transfer costs, and what to know before it is signed. */
export interface Quote {
  readonly calls: ReadonlyArray<Call.Call<unknown, PortalError>>;
  readonly fee: bigint;
  /** The ether to keep for the fee, which may go up until the transaction is in a block. */
  readonly reserve: bigint;
  /** What the last two steps of a withdrawal cost on Ethereum, at the price of now. */
  readonly later?: bigint;
  /** How long a withdrawal waits on Ethereum, as the contracts say. */
  readonly wait?: Duration.Duration | undefined;
  readonly warning?: string;
}

const quoteDeposit = (token: Token, amount: bigint, account: Address.Address) =>
  Effect.gen(function* () {
    const there = yield* Effect.gen(function* () {
      const { ether } = yield* holdings(account, undefined);
      if (!token.at) return { ether };
      // Two addresses that are not one token: the bridge would keep the deposit and give nothing.
      const remote = yield* MintableErc20(token.at.l2)
        .remoteToken()
        .pipe(Effect.catchTag(Call.contractTags, () => Effect.succeed(undefined)));
      if (remote !== token.at.ethereum) {
        return yield* refuse(`${token.symbol} has no counterpart on ${l2.name}: it would be lost`);
      }
      return { ether };
    }).pipe(Transport.on(l2));

    return yield* Effect.gen(function* () {
      yield* onlyKeys(account);
      const { ether, units } = yield* holdings(account, token.at?.ethereum);
      if (amount > units) {
        return yield* refuse(`You have ${show(units, token.decimals)} ${token.symbol}`);
      }
      const bridge = l2.opStack.l1StandardBridge;
      const calls = token.at
        ? [
            ...((yield* Erc20(token.at.ethereum).allowance(account, bridge)) >= amount
              ? []
              : [Erc20(token.at.ethereum).approve(bridge, amount)]),
            Deposit.erc20(l2, {
              token: token.at.ethereum,
              remoteToken: token.at.l2,
              to: account,
              amount,
            }),
          ]
        : [Deposit.ether(l2, { to: account, value: amount })];
      const { fee, maxFee } = yield* Tx.estimate(calls, { from: account });
      yield* enough(maxFee + (token.at ? 0n : amount), ether, ethereum);
      const isStuck = token.at && there.ether === 0n;
      return {
        calls,
        fee,
        reserve: maxFee,
        ...(isStuck && {
          warning: `You have no ETH on ${l2.name}. You will need some to move your ${token.l2Symbol} there`,
        }),
      };
    }).pipe(Transport.on(ethereum));
  });

const quoteWithdrawal = (token: Token, amount: bigint, account: Address.Address) =>
  Effect.gen(function* () {
    const there = yield* Effect.all({
      ether: Call.balance(account),
      price: Eth.gasPrice(),
      delays: Withdrawal.delays(l2),
    }).pipe(Transport.on(ethereum));

    return yield* Effect.gen(function* () {
      yield* onlyKeys(account);
      const { ether, units } = yield* holdings(account, token.at?.l2);
      if (amount > units) {
        return yield* refuse(`You have ${show(units, token.decimals)} ${token.l2Symbol}`);
      }
      const call = token.at
        ? Withdrawal.erc20({ token: token.at.l2, to: account, amount })
        : Withdrawal.ether({ to: account, value: amount });
      const { fee, maxFee } = yield* Fee.estimate(call, { from: account });
      yield* enough(maxFee + (token.at ? 0n : amount), ether, l2);
      const later = there.price * (GAS.prove + GAS.finish);
      return {
        calls: [call],
        fee,
        reserve: maxFee,
        later,
        wait: there.delays.afterProof,
        ...(there.ether < later && {
          warning: `You have ${showFee(there.ether)} on ${ethereum.name}. The last two steps are paid there, about ${showFee(later)}: bring some before you come back`,
        }),
      };
    }).pipe(Transport.on(l2));
  });

/** What a transfer costs. Fails with `Refused` when it should not be sent. */
export const quote = (
  direction: Direction,
  token: Token,
  amount: bigint,
  account: Address.Address,
) =>
  Effect.gen(function* () {
    const quote: Quote =
      direction === "deposit"
        ? yield* quoteDeposit(token, amount, account)
        : yield* quoteWithdrawal(token, amount, account);
    return quote;
  });

/** Brings the wallet to a chain. One that does not know the chain is offered to add it. */
export const bring = (chain: Chain.Chain) =>
  Effect.gen(function* () {
    const state = yield* Connection.get;
    if (state.status === "connected" && state.chainId === chain.id) return;
    yield* Connection.switchChain(chain);
  });

/** Signs what a transfer needs, and keeps it as soon as the wallet answers. */
export const send = (
  direction: Direction,
  token: Token,
  amount: bigint,
  account: Address.Address,
  say: (text: string) => void,
) =>
  Effect.gen(function* () {
    const from = fromOf(direction);
    const { calls } = yield* quote(direction, token, amount, account);
    say(`Your wallet goes to ${from.name}…`);
    yield* bring(from);
    yield* Effect.gen(function* () {
      const steps = yield* Tx.plan(calls);
      for (const step of steps.slice(0, -1)) {
        say(`Approve ${token.symbol} in your wallet`);
        const pending = yield* Tx.submit(step);
        say(`Approving ${token.symbol}…`);
        yield* Tx.wait(pending);
      }
      // Kept before the wallet is asked: a page that is closed now may leave a transfer behind.
      const transfer: Transfer = {
        id: newId(),
        direction,
        account,
        what: `${show(amount, token.decimals)} ${symbolOn(token, from)}`,
      };
      keep(transfer);
      say("Confirm in your wallet");
      const first = yield* Tx.submit(steps.at(-1)!).pipe(
        Effect.tapError((error) => Effect.sync(() => isUnsent(error) && remove(transfer.id))),
      );
      keep({ ...transfer, first });
    }).pipe(Transport.on(from));
  });

/** Whether a failure of a submit says that nothing went out. */
const isUnsent = (error: Failure) => !(error._tag === "SignerError" && UNSURE.has(error.reason));
const UNSURE = new Set<string>(["Unknown", "Disconnected", "AlreadyKnown"]);
