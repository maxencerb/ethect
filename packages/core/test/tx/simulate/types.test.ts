import { describe, expectTypeOf, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  Abi,
  Address,
  Call,
  Fn,
  type Hex,
  type Revert,
  type Signer,
  type Transport,
  Tx,
  type _,
} from "../../../src/index.ts";
import {
  type ExceededMaxDeposit,
  type ExceededMaxWithdraw,
  type Failed,
  type InsufficientAllowance,
  type InsufficientBalance,
  type InvalidReceiver,
  type InvalidSpender,
  Probe,
  Token,
  Vault,
} from "../../contract/definitions.ts";

const user = Address.zero;
const burn = Fn.nonpayable<[value: _]>()("burn", { inputs: [Abi.uint256] });
const USDC = Address.zero;
const VAULT = Address.zero;
const PROBE = Address.zero;
const approve = { to: USDC, data: Token.approve(user, 1n) };
const deposit = { to: VAULT, data: Vault.deposit(1n, user) };

type TokenError = InsufficientBalance | InvalidReceiver | InsufficientAllowance | InvalidSpender;
type VaultError = TokenError | ExceededMaxDeposit | ExceededMaxWithdraw;
/** What any simulation can fail with, beyond a call that reverts. */
type Failure = Tx.Unsupported | Abi.Error | Transport.Error;

// The assertions are checked by `vp check`: the effects built here are never run.
describe("types of Tx.simulate", () => {
  it("gives the results as a tuple of what each call returns, in order", () => {
    const simulation = Tx.simulate([approve, deposit], { from: user });
    expectTypeOf<Effect.Success<typeof simulation>["results"]>().toEqualTypeOf<
      readonly [boolean, bigint]
    >();
    // a view and a raw call, which returns bytes
    const mixed = Tx.simulate([
      { to: USDC, data: Token.balanceOf(user) },
      { to: user, data: "0x" },
    ]);
    expectTypeOf<Effect.Success<typeof mixed>["results"]>().toEqualTypeOf<
      readonly [bigint, Hex.Hex]
    >();
    // a function that returns nothing
    const nothing = Tx.simulate([
      { to: user, data: burn(1n) },
      { to: USDC, data: Token.balanceOf(user) },
    ]);
    expectTypeOf<Effect.Success<typeof nothing>["results"]>().toEqualTypeOf<
      readonly [void, bigint]
    >();
  });

  it("gives what each function returns, and bytes for raw data, ether alone and a deployment", () => {
    const shapes = Tx.simulate([
      deposit,
      { to: PROBE, data: Probe.pay(), value: 1n },
      { to: user, data: "0xd0e30db0", value: 1n },
      { to: user, value: 1n },
      { data: "0x6080" },
    ]);
    expectTypeOf<Effect.Success<typeof shapes>["results"]>().toEqualTypeOf<
      readonly [bigint, bigint, Hex.Hex, Hex.Hex, Hex.Hex]
    >();
    // the errors are those of the two functions: the rest declare none
    expectTypeOf<Effect.Error<typeof shapes>>().toEqualTypeOf<
      Tx.Reverted<VaultError | Failed> | Signer.Error | Failure
    >();
    // @ts-expect-error value goes only with a payable function, raw data or no data
    void Tx.simulate([{ to: USDC, data: Token.approve(user, 1n), value: 1n }]);
  });

  it("gives one call as the tuple of itself", () => {
    const simulation = Tx.simulate(deposit);
    expectTypeOf<Effect.Success<typeof simulation>["results"]>().toEqualTypeOf<readonly [bigint]>();
  });

  it("gives calls whose number is not known as a list", () => {
    const transfers = [user, user].map((to) => ({ to: USDC, data: Token.transfer(to, 1n) }));
    const simulation = Tx.simulate(transfers);
    expectTypeOf<Effect.Success<typeof simulation>["results"]>().toEqualTypeOf<
      ReadonlyArray<boolean>
    >();
  });

  it("gives a gas limit per call, which may not be there unless simulateV1 is named", () => {
    type Gas<T> = Effect.Success<T>["gas" & keyof Effect.Success<T>];
    const calls = [approve, deposit] as const;
    // named: the node measures every call, and a program needs no check to read a limit
    const measured = Tx.simulate(calls, { from: user, method: "simulateV1" });
    expectTypeOf<Gas<typeof measured>>().toEqualTypeOf<readonly [bigint, bigint]>();
    expectTypeOf<Effect.Success<typeof measured>>().toExtend<Tx.Simulation<typeof calls>>();
    expectTypeOf<Effect.Success<typeof measured>>().toEqualTypeOf<
      Tx.Simulation<typeof calls, never>
    >();
    const one = Tx.simulate(approve, { method: "simulateV1" });
    expectTypeOf<Gas<typeof one>>().toEqualTypeOf<readonly [bigint]>();
    const several = Tx.simulate(
      [user, user].map(() => approve),
      { method: "simulateV1" },
    );
    expectTypeOf<Gas<typeof several>>().toEqualTypeOf<ReadonlyArray<bigint>>();
    // not named, the other one, or one that is known only when the program runs: maybe none
    type Maybe = readonly [bigint, bigint] | undefined;
    const unnamed = Tx.simulate(calls, { from: user });
    expectTypeOf<Gas<typeof unnamed>>().toEqualTypeOf<Maybe>();
    const override = Tx.simulate(calls, { method: "override" });
    expectTypeOf<Gas<typeof override>>().toEqualTypeOf<Maybe>();
    const either = (method: Tx.SimulateOptions["method"]) =>
      Tx.simulate(calls, method === undefined ? {} : { method });
    expectTypeOf<Gas<ReturnType<typeof either>>>().toEqualTypeOf<Maybe>();
    expectTypeOf<Tx.Simulation<[]>["gas"]>().toEqualTypeOf<readonly [] | undefined>();
  });

  it("fails with the errors every call declares, and with a sender needs a transport only", () => {
    const simulation = Tx.simulate([approve, deposit], { from: user });
    expectTypeOf<Effect.Error<typeof simulation>>().toEqualTypeOf<
      Tx.Reverted<VaultError> | Failure
    >();
    expectTypeOf<Effect.Services<typeof simulation>>().toEqualTypeOf<Transport.Transport>();
    expectTypeOf<Effect.Success<typeof simulation>>().toExtend<
      Tx.Simulation<readonly [Call.Call<boolean, TokenError>, Call.Call<bigint, VaultError>]>
    >();
    // a raw call declares no error
    const raw = Tx.simulate({ to: user, data: "0x" }, { from: user });
    expectTypeOf<Effect.Error<typeof raw>>().toEqualTypeOf<Tx.Reverted<never> | Failure>();
  });

  it("asks the signer who sends, unless `from` is given", () => {
    type Asked<T> = [Effect.Services<T>, Extract<Effect.Error<T>, Signer.Error>];
    type Alone = [Transport.Transport, never];
    type WithSigner = [Transport.Transport | Signer.Sender, Signer.Error];
    const calls = [approve, deposit] as const;
    const given = Tx.simulate(calls, { from: user, method: "simulateV1" });
    expectTypeOf<Asked<typeof given>>().toEqualTypeOf<Alone>();
    const unsaid = Tx.simulate(calls);
    expectTypeOf<Asked<typeof unsaid>>().toEqualTypeOf<WithSigner>();
    const other = Tx.simulate(calls, { block: 1n });
    expectTypeOf<Asked<typeof other>>().toEqualTypeOf<WithSigner>();
    // one that is known only when the program runs: the signer may be asked
    const perhaps = (from: Address.Address | undefined) => Tx.simulate(calls, { from });
    expectTypeOf<Asked<ReturnType<typeof perhaps>>>().toEqualTypeOf<WithSigner>();
    const passed = (options: Tx.SimulateOptions) => Tx.simulate(calls, options);
    expectTypeOf<Asked<ReturnType<typeof passed>>>().toEqualTypeOf<WithSigner>();
    // given as a value, it keeps what the call returns and declares
    const piped = Vault(VAULT).deposit(1n, user).pipe(Tx.simulate);
    expectTypeOf<Asked<typeof piped>>().toEqualTypeOf<WithSigner>();
    expectTypeOf<Effect.Success<typeof piped>["results"]>().toEqualTypeOf<readonly [bigint]>();
    expectTypeOf<Extract<Effect.Error<typeof piped>, { _tag: "TxReverted" }>>().toEqualTypeOf<
      Tx.Reverted<VaultError>
    >();
    // a preview and an estimate ask the same
    const previewed = Tx.preview(calls, { from: user, metadata: true });
    expectTypeOf<Asked<typeof previewed>>().toEqualTypeOf<Alone>();
    const seen = Tx.preview(calls, { metadata: true });
    expectTypeOf<Asked<typeof seen>>().toEqualTypeOf<WithSigner>();
    const passedOn = (options: Tx.PreviewOptions) => Tx.preview(calls, options);
    expectTypeOf<Asked<ReturnType<typeof passedOn>>>().toEqualTypeOf<WithSigner>();
    // @ts-expect-error a misspelt key is no option, beside one that is
    void Tx.simulate(calls, { from: user, blok: 1n });
  });

  it("gives the reason of a revert as one of those errors, or as a plain revert", () => {
    const handled = Tx.simulate([deposit], { from: user }).pipe(
      Effect.catchTag("TxReverted", (error) => {
        expectTypeOf(error.reason).toEqualTypeOf<VaultError | Revert.Revert | Tx.Unexplained>();
        expectTypeOf(error.call).toEqualTypeOf<number | undefined>();
        // what the node said of a call that failed and did not revert, when it said something
        expectTypeOf(error.cause).toEqualTypeOf<Transport.Error | undefined>();
        return Effect.succeed(
          error.reason._tag === "ERC4626ExceededMaxDeposit" ? error.reason.max : 0n,
        );
      }),
    );
    expectTypeOf<Effect.Error<typeof handled>>().toEqualTypeOf<Failure>();
  });

  it("takes a sender, a block, a state and one of two methods", () => {
    void Tx.simulate([approve], {
      from: user,
      block: "finalized",
      stateOverride: { [user]: { balance: 1n } },
      method: "override",
    });
    expectTypeOf<NonNullable<Tx.SimulateOptions["method"]>>().toEqualTypeOf<
      "override" | "simulateV1"
    >();
    const calls = [approve] as const;
    // @ts-expect-error there are two methods
    void Tx.simulate(calls, { method: "trace" });
    // @ts-expect-error a sender is a validated address
    void Tx.simulate(calls, { from: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" });
    // @ts-expect-error what is simulated is calls
    void Tx.simulate([Token.approve]);
  });
});

describe("types of Tx.preview", () => {
  const calls = [approve, deposit] as const;

  it("gives what Tx.simulate does, a gas limit per call, and what changed", () => {
    const preview = Tx.preview(calls, { from: user });
    type Given = Effect.Success<typeof preview>;
    expectTypeOf<Given>().toEqualTypeOf<Tx.Preview<typeof calls>>();
    expectTypeOf<Given["results"]>().toEqualTypeOf<readonly [boolean, bigint]>();
    expectTypeOf<Given["gas"]>().toEqualTypeOf<readonly [bigint, bigint]>();
    expectTypeOf<Given["changes"]>().toEqualTypeOf<ReadonlyArray<Tx.Change>>();
    expectTypeOf<Given["unread"]>().toEqualTypeOf<ReadonlyArray<Tx.Unread>>();
    expectTypeOf<Given["approvals"]>().toEqualTypeOf<ReadonlyArray<Tx.Approval>>();
    expectTypeOf<Effect.Error<typeof preview>>().toEqualTypeOf<Tx.Reverted<VaultError> | Failure>();
    expectTypeOf<Effect.Services<typeof preview>>().toEqualTypeOf<Transport.Transport>();
    // one call, and calls whose number is not known
    const one = Tx.preview(deposit);
    expectTypeOf<Effect.Success<typeof one>["results"]>().toEqualTypeOf<readonly [bigint]>();
    const many = Tx.preview([user, user].map(() => approve));
    expectTypeOf<Effect.Success<typeof many>["gas"]>().toEqualTypeOf<ReadonlyArray<bigint>>();
  });

  it("gives a symbol and decimals only when they are asked for", () => {
    type Token<P> = Extract<
      P extends Effect.Effect<infer A extends Tx.Preview<any, any>, any, any>
        ? A["changes"][number]
        : never,
      { readonly _tag: "Token" }
    >;
    const plain = Tx.preview(calls, { from: user });
    expectTypeOf<Token<typeof plain>>().toEqualTypeOf<Tx.Change.Token>();
    expectTypeOf<Token<typeof plain>>().not.toHaveProperty("symbol");
    const without = Tx.preview(calls, { metadata: false });
    expectTypeOf<Token<typeof without>>().toEqualTypeOf<Tx.Change.Token>();
    const described = Tx.preview(calls, { metadata: true });
    expectTypeOf<Token<typeof described>>().toEqualTypeOf<Tx.Change.DescribedToken>();
    expectTypeOf<Token<typeof described>["decimals"]>().toEqualTypeOf<number | undefined>();
    // known only when the program runs: they may not be there
    const maybe = (metadata: boolean) => Tx.preview(calls, { metadata });
    expectTypeOf<Token<ReturnType<typeof maybe>>>().toEqualTypeOf<
      Tx.Change.Token | Tx.Change.DescribedToken
    >();
  });

  it("gives approvals, described when they are asked for", () => {
    type Approvals<P> =
      P extends Effect.Effect<infer A extends Tx.Preview<any, any>, any, any>
        ? A["approvals"][number]
        : never;
    const plain = Tx.preview(calls, { from: user });
    expectTypeOf<Approvals<typeof plain>>().toEqualTypeOf<
      Tx.Approval.Token | Tx.Approval.Nft | Tx.Approval.All
    >();
    const described = Tx.preview(calls, { metadata: true });
    expectTypeOf<Approvals<typeof described>>().toEqualTypeOf<Tx.Approval.Described>();
  });

  it("takes an account and tokens, and no method: one node method says it", () => {
    void Tx.preview(calls, { account: user, tokens: [USDC], block: "finalized" });
    // @ts-expect-error the balances are read with eth_simulateV1
    void Tx.preview(calls, { method: "override" });
    // @ts-expect-error an account is a validated address
    void Tx.preview(calls, { account: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" });
    // @ts-expect-error what is previewed is calls
    void Tx.preview([Token.approve]);
  });
});

describe("types of Tx.simulateBlocks", () => {
  it("gives a tuple of blocks, each with the tuple of what its calls return", () => {
    const blocks = Tx.simulateBlocks(
      [
        { calls: [approve, deposit] },
        { blockOverride: { time: 1n }, calls: [{ to: USDC, data: Token.balanceOf(user) }] },
      ],
      { from: user },
    );
    type Blocks = Effect.Success<typeof blocks>;
    expectTypeOf<Blocks[0]["results"]>().toEqualTypeOf<readonly [boolean, bigint]>();
    expectTypeOf<Blocks[1]["results"]>().toEqualTypeOf<readonly [bigint]>();
    expectTypeOf<Blocks["length"]>().toEqualTypeOf<2>();
    // the errors of the calls of every block, and no signer with a `from`
    expectTypeOf<Effect.Error<typeof blocks>>().toEqualTypeOf<Tx.Reverted<VaultError> | Failure>();
    expectTypeOf<Effect.Services<typeof blocks>>().toEqualTypeOf<Transport.Transport>();
  });

  it("needs a signer when no `from` is given", () => {
    const blocks = Tx.simulateBlocks([{ calls: [approve] }]);
    expectTypeOf<Effect.Services<typeof blocks>>().toEqualTypeOf<
      Transport.Transport | Signer.Sender
    >();
    expectTypeOf<Effect.Error<typeof blocks>>().toEqualTypeOf<
      Tx.Reverted<TokenError> | Signer.Error | Failure
    >();
  });

  it("gives a list for blocks whose number is not known", () => {
    const blocks = Tx.simulateBlocks(
      [1n, 2n].map((time) => ({
        blockOverride: { time },
        calls: [deposit],
      })),
    );
    expectTypeOf<Effect.Success<typeof blocks>[number]["results"]>().toEqualTypeOf<
      ReadonlyArray<bigint>
    >();
  });

  it("refuses what a block and the options do not have", () => {
    // @ts-expect-error it is `blockOverride`, as in the options of a simulation
    void Tx.simulateBlocks([{ calls: [approve], blockOverrides: { time: 1n } }]);
    // @ts-expect-error a method has no choice here
    void Tx.simulateBlocks([{ calls: [approve] }], { method: "override" });
    // @ts-expect-error what a block pretends is said in the block
    void Tx.simulateBlocks([{ calls: [approve] }], { blockOverride: { time: 1n } });
  });
});
