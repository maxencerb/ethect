import { Data, Effect, Schema } from "effect";
import { Abi, type Chain, Ev, Fn, Hash, type Hex, Transport } from "@ethect/core";
import { OptimismPortal, Withdrawal } from "@ethect/core/op-stack";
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

const Messenger = Abi.parse([
  "function relayMessage(uint256 nonce, address sender, address target, uint256 value, uint256 minGasLimit, bytes message) payable",
]);
const Bridge = Abi.parse([
  "function finalizeBridgeERC20(address localToken, address remoteToken, address from, address to, uint256 amount, bytes extraData)",
]);

/** What a message over the bridge moves, in words, from its ether and its calldata. */
const describe = (value: bigint, data: Hex.Hex, from: Chain.Any) =>
  Effect.gen(function* () {
    // A token travels as a call of the messenger, that calls the bridge of the other side.
    const relayed = yield* Fn.decodeCall([Messenger.relayMessage], data);
    const { args } = yield* Fn.decodeCall([Bridge.finalizeBridgeERC20], relayed.args[5]);
    const [local, remote, , , amount] = args;
    const token = TOKENS.find(({ at }) => at && (at.ethereum === local || at.ethereum === remote));
    return token ? `${show(amount, token.decimals)} ${symbolOn(token, from)}` : "A token";
  }).pipe(
    Effect.catchTag("AbiError", () =>
      Effect.succeed(value > 0n ? `${show(value, ETH.decimals)} ETH` : "A message"),
    ),
  );

const readWithdrawals = (receipt: Receipt.Receipt) =>
  Effect.gen(function* () {
    const withdrawals = yield* Withdrawal.of(l2, receipt);
    return yield* Effect.forEach(withdrawals, ({ value, data }) => describe(value, data, l2));
  }).pipe(Transport.on(l2));

const readDeposits = (receipt: Receipt.Receipt) => {
  // The gas of the L2 is at 64, the call after its nine bytes. The ether is in the first word.
  const deposits = Ev.decode(OptimismPortal.TransactionDeposited, receipt.logs).filter(
    ({ log }) => log.address === l2.opStack.portal,
  );
  return Effect.forEach(deposits, ({ opaqueData }) =>
    describe(
      BigInt(opaqueData.slice(0, 66)),
      `0x${opaqueData.slice(2 + 2 * 73)}` as Hex.Hex,
      ethereum,
    ),
  );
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
      const moved = yield* (
        direction === "deposit" ? readDeposits(receipt) : readWithdrawals(receipt)
      ).pipe(Effect.mapError((error) => lost(inWords(error, chain))));
      if (moved.length === 0) return yield* notFirst(receipt);
      keep({
        id: newId(),
        direction,
        account: receipt.from,
        what: moved.join(" and "),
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
