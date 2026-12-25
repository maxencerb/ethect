import { Data, Effect, Schema } from "effect";
import { type Chain, Ev, Hash, Transport } from "@ethect/core";
import { Deposit, OptimismPortal, Withdrawal } from "@ethect/core/op-stack";
import { Eth, type Receipt } from "@ethect/core/rpc";
import { symbolOn } from "./bridge.ts";
import { ethereum, l2 } from "./chains.ts";
import { inWords } from "./errors.ts";
import { ETH, show, TOKENS } from "./tokens.ts";
import { all, hashOf, keep, newId, type Transfer } from "./transfers.ts";

class NotFound extends Data.TaggedError("NotFound")<{ readonly message: string }> {}
const lost = (message: string) => new NotFound({ message });

const hashFrom = (text: string) =>
  Schema.decodeUnknownEffect(Hash.schema)(text.trim()).pipe(
    Effect.mapError(() => lost("A hash is 0x and 64 characters. Your wallet has it")),
  );

/** What crossed the bridge, in words, with the names tokens have on the chain it left. */
const inShort = (moved: Deposit.Moved, from: Chain.Chain) => {
  switch (moved._tag) {
    case "Ether":
      return `${show(moved.amount, ETH.decimals)} ETH`;
    case "Token": {
      const { token: left, remoteToken: arrived } = moved;
      // both: whoever sent it could give any two addresses
      const token = TOKENS.find(({ at }) =>
        from.id === l2.id
          ? at?.l2 === left && at.ethereum === arrived
          : at?.ethereum === left && at.l2 === arrived,
      );
      return token ? `${show(moved.amount, token.decimals)} ${symbolOn(token, from)}` : "A token";
    }
    case "Message":
      return moved.value > 0n
        ? `A message with ${show(moved.value, ETH.decimals)} ETH`
        : "A message";
  }
};

/** Finds a transfer from the hash of its first transaction, on either chain, and keeps it. */
export const find = (text: string) =>
  Effect.gen(function* () {
    const hash = yield* hashFrom(text);
    if (all().some((transfer) => hashOf(transfer) === hash)) {
      return yield* lost("This transfer is in the list already");
    }
    const look = (chain: Chain.Chain) =>
      Eth.getTransactionReceipt(hash).pipe(Transport.on(chain), Effect.result);
    const [there, here] = yield* Effect.all([look(ethereum), look(l2)], {
      concurrency: "unbounded",
    });

    const receipts = { deposit: there, withdrawal: here } as const;
    for (const direction of ["deposit", "withdrawal"] as const) {
      const looked = receipts[direction];
      if (looked._tag === "Failure" || looked.success === null) continue;
      const receipt = looked.success;
      if (receipt.status === "reverted") {
        return yield* lost("This transaction failed: nothing was moved");
      }
      const chain = direction === "deposit" ? ethereum : l2;
      const moved =
        direction === "deposit"
          ? Deposit.describe(l2, receipt)
          : (yield* Withdrawal.of(l2, receipt).pipe(
              Transport.on(l2),
              Effect.mapError((error) => lost(inWords(error, chain))),
            )).map(Withdrawal.describe);
      if (moved.length === 0) return yield* notFirst(receipt);
      keep({
        id: newId(),
        direction,
        account: receipt.from,
        what: moved.map((one) => inShort(one, chain)).join(" and "),
        first: {
          _tag: "Transactions",
          hashes: [hash],
          from: receipt.from,
          chainId: chain.id,
        },
      });
      return "";
    }
    // One chain that says nothing is no proof that the transfer is not there.
    for (const [looked, chain] of [
      [there, ethereum],
      [here, l2],
    ] as const) {
      if (looked._tag === "Failure") return inWords(looked.failure, chain);
    }
    return yield* lost(
      `Neither ${ethereum.name} nor ${l2.name} has this transaction. It may not be in a block yet`,
    );
  }).pipe(Effect.catchTag("NotFound", ({ message }) => Effect.succeed(message)));

/** A transaction that starts no transfer. It may be the second or the third of a withdrawal. */
const notFirst = ({ logs }: Receipt.Receipt) => {
  const isStep =
    Ev.decode([OptimismPortal.WithdrawalProven, OptimismPortal.WithdrawalFinalized], logs).length >
    0;
  return lost(
    isStep
      ? `This is a later step of a withdrawal. Give the hash of the first one, on ${l2.name}`
      : "This transaction moves nothing over the bridge",
  );
};

/** Gives a transfer that nobody was sure of the hash its owner found in their wallet. */
export const complete = (transfer: Transfer, text: string) =>
  Effect.map(hashFrom(text), (hash) => {
    const { account, direction } = transfer;
    const chainId = (direction === "deposit" ? ethereum : l2).id;
    keep({
      ...transfer,
      first: { _tag: "Transactions", hashes: [hash], from: account, chainId },
    });
    return "";
  }).pipe(Effect.catch(({ message }) => Effect.succeed(message)));
