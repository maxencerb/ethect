import { describe, expectTypeOf, it } from "@effect/vitest";
import { DateTime, Effect, Option, Stream } from "effect";
import { base, mainnet, unichain } from "../../src/chains.ts";
import {
  type Address,
  type Call,
  Chain,
  type Signer,
  type Transport,
  Tx,
} from "../../src/index.ts";
import {
  Deposit,
  Fee,
  type MintableErc20,
  type OptimismPortal,
  Withdrawal,
} from "../../src/op-stack.ts";
import type { DepositError, FinalizeError, ProveError } from "../../src/op-stack/OptimismPortal.ts";
import type { Proof, Receipt } from "../../src/rpc.ts";

const to = `0x${"a1".repeat(20)}` as Address.Address;
const withdrawal = {} as Withdrawal.Withdrawal;

type Reads = Call.Reader | Transport.Transport;

describe("deposits", () => {
  it("are for a chain that has a portal, which `Chain.make` says by its fields", () => {
    // @ts-expect-error Ethereum settles on no other chain
    const refused = () => Deposit.ether(mainnet, { to, value: 1n });
    expectTypeOf(refused).toBeFunction();
    const { id, name, nativeCurrency, rpc, sourceId, opStack } = unichain;
    const fields = { id, name, nativeCurrency, rpc };
    expectTypeOf(Chain.make({ ...fields, sourceId, opStack })).toEqualTypeOf<Chain.OpStack>();
    expectTypeOf(Chain.make(fields)).toEqualTypeOf<Chain.Chain>();
  });

  it("are calls with the errors of the portal, and carry their ether themselves", () => {
    const ether = Deposit.ether(base, { to, value: 1n });
    expectTypeOf(ether).toEqualTypeOf<Call.Write<void, DepositError, "payable">>();
    const send = Tx.send(ether);
    expectTypeOf<Effect.Success<typeof send>>().toEqualTypeOf<Receipt.Receipt>();
    expectTypeOf<Effect.Services<typeof send>>().toEqualTypeOf<
      Signer.Sender | Transport.Transport
    >();
  });

  it("need a gas limit as soon as they have data", () => {
    expectTypeOf(Deposit.ether(base, { to, data: "0x12", gas: 60_000n })).toBeObject();
    // @ts-expect-error nothing on the L1 can estimate it
    const refused = () => Deposit.ether(base, { to, value: 1n, data: "0x12" });
    expectTypeOf(refused).toBeFunction();
  });

  it("are waited for with no `TxDropped` to handle, and with what a deposit alone can meet", () => {
    const waiting = () => Deposit.wait({} as Tx.Transactions);
    expectTypeOf(waiting).returns.toEqualTypeOf<
      Effect.Effect<
        ReadonlyArray<Receipt.Receipt>,
        | Tx.Reverted<never>
        | Deposit.Missing
        | Deposit.Undelivered
        | Tx.Lost
        | Tx.Unsupported
        | Transport.UnknownChain
        | Transport.Error,
        Transport.Transport
      >
    >();
  });
});

describe("the end of a deposit", () => {
  it("is told from a node that did not answer, with what each failure holds", () => {
    const waiting = () => Deposit.wait({} as Tx.Transactions);
    type Failure = Effect.Error<ReturnType<typeof waiting>>;
    const over = (error: Failure) => (Tx.isOutcome(error) ? error : undefined);
    expectTypeOf(over).returns.toEqualTypeOf<
      Tx.Reverted<never> | Deposit.Missing | Deposit.Undelivered | undefined
    >();
    const open = (error: Failure) => (Tx.isOutcome(error) ? undefined : error);
    expectTypeOf(open).returns.toEqualTypeOf<
      Tx.Lost | Tx.Unsupported | Transport.UnknownChain | Transport.Error | undefined
    >();
  });
});

describe("withdrawals", () => {
  it("say what each step needs and fails with", () => {
    expectTypeOf(Withdrawal.status(withdrawal)).toEqualTypeOf<
      Effect.Effect<
        Withdrawal.Status,
        Withdrawal.Unsupported | Transport.UnknownChain | Call.Error,
        Reads
      >
    >();
    expectTypeOf(Withdrawal.status(withdrawal, { submitter: to })).toEqualTypeOf<
      ReturnType<typeof Withdrawal.status>
    >();
    expectTypeOf(Withdrawal.of(base, { logs: [] })).toEqualTypeOf<
      Effect.Effect<
        ReadonlyArray<Withdrawal.Withdrawal>,
        Transport.UnknownChain | Transport.Error,
        Transport.Transport
      >
    >();
    expectTypeOf(
      Withdrawal.changes(withdrawal, { interval: "10 minutes", submitter: to }),
    ).toEqualTypeOf<
      Stream.Stream<
        Withdrawal.Status,
        Withdrawal.Unsupported | Transport.UnknownChain | Call.Error,
        Reads
      >
    >();
    const prove = Withdrawal.prove(withdrawal, [{} as Withdrawal.Game]);
    expectTypeOf(prove).toEqualTypeOf<
      Effect.Effect<
        Call.Write<void, ProveError>,
        | Withdrawal.NoGame
        | Withdrawal.Undone
        | Proof.Invalid
        | Transport.UnknownChain
        | Transport.Error,
        Transport.Transport
      >
    >();
    expectTypeOf(Withdrawal.finalize(withdrawal, { submitter: to })).toEqualTypeOf<
      Call.Write<void, FinalizeError>
    >();
    expectTypeOf(Withdrawal.fromJson(base, null)).toEqualTypeOf<
      Effect.Effect<Option.Option<Withdrawal.Withdrawal>, Withdrawal.Unsupported>
    >();
    // a program that goes on with a stored one fails with what it failed with already
    const resume = Effect.flatMap(Withdrawal.fromJson(base, null), (kept) =>
      Option.isSome(kept) ? Withdrawal.status(kept.value) : Effect.succeed(undefined),
    );
    expectTypeOf<Effect.Error<typeof resume>>().toEqualTypeOf<
      Effect.Error<ReturnType<typeof Withdrawal.status>>
    >();
  });

  it("are proved with the games of a status that has some", () => {
    // @ts-expect-error a proof needs one game or more
    const refused = () => Withdrawal.prove(withdrawal, []);
    expectTypeOf(refused).toBeFunction();
  });

  it("have a status that a switch goes through, each with what it holds", () => {
    expectTypeOf<Withdrawal.Status["readAt"]>().toEqualTypeOf<DateTime.Utc>();
    const said = (status: Withdrawal.Status): DateTime.Utc | string | undefined => {
      switch (status._tag) {
        case "WaitingToProve":
        case "ChallengePeriod":
          return status.until;
        case "ReadyToProve":
          return status.games[0].address;
        case "ReadyToFinalize":
          return status.proof.submitter;
        case "Paused":
        case "Finalized":
          return status._tag;
      }
    };
    expectTypeOf(said).toBeFunction();
  });
});

describe("fees", () => {
  it("fail with the errors of the call that was estimated", () => {
    const estimate = (call: Call.Write<void, ProveError>) => Fee.estimate(call, { from: to });
    type Estimate = ReturnType<typeof estimate>;
    expectTypeOf<Effect.Success<Estimate>>().toEqualTypeOf<
      Fee.Estimate<readonly [Tx.EstimatedFields]>
    >();
    expectTypeOf<Effect.Services<Estimate>>().toEqualTypeOf<Reads>();
    // those of `Tx.estimate`: what handles one handles the other
    type Cost = ReturnType<typeof Tx.estimate<Call.Write<void, ProveError>>>;
    expectTypeOf<Effect.Error<Estimate>>().toEqualTypeOf<Effect.Error<Cost> | Call.Error>();
    expectTypeOf<Fee.Estimate>().toExtend<Tx.Cost>();
  });
});

describe("contracts", () => {
  it("are contracts like those of an application", () => {
    type Portal = ReturnType<typeof OptimismPortal>;
    expectTypeOf<ReturnType<Portal["paused"]>>().toEqualTypeOf<Call.Read<boolean, never>>();
    type Token = ReturnType<typeof MintableErc20>;
    expectTypeOf<ReturnType<Token["remoteToken"]>>().toEqualTypeOf<
      Call.Read<Address.Address, never>
    >();
  });
});
