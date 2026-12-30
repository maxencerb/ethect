import { describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import {
  Bundler,
  EntryPoint,
  Passkey,
  Paymaster,
  SmartAccount,
  UserOperation,
} from "../../src/erc4337.ts";
import {
  type _,
  Abi,
  Address,
  type Call,
  Contract,
  type Delegation,
  Fn,
  type Hash,
  type Hex,
  Signer,
  SignOnly,
  type Transport,
  type Tx,
} from "../../src/index.ts";
import { MockProvider } from "../../src/testing.ts";
import { InsufficientBalance } from "../contract/definitions.ts";

// Values that are never read: the layers and the effects built from them are never run.
const secret = Redacted.make("never read");
const key = Signer.privateKey(secret);
const wallet = Signer.wallet(MockProvider.make([]));
const credential = {} as Passkey.Credential;
const account = {} as SmartAccount.SmartAccount;
const operation = {} as UserOperation.UserOperation;
const entryPoint = {} as EntryPoint.EntryPoint;
const call = {} as Call.Call<unknown, never>;

const Mine = Contract.make({
  payOut: Fn.nonpayable<[amount: _]>()("payOut", { inputs: [Abi.uint256] }),
  InsufficientBalance,
})(Address.zero);

type Sends = Signer.Signer | Signer.Sender;
type Network = Bundler.Bundler | Transport.Transport;

// The assertions are checked by `vp check`.
describe("types of smart accounts", () => {
  it("an account is a value, from what owns it", () => {
    expectTypeOf(SmartAccount.coinbase()).toEqualTypeOf<
      Effect.Effect<SmartAccount.SmartAccount, Signer.Error, Signer.Digests>
    >();
    expectTypeOf(SmartAccount.coinbasePasskey(credential)).toEqualTypeOf<
      Effect.Effect<SmartAccount.SmartAccount, Signer.Error, Passkey.Passkey>
    >();
    // the two members of an account that sign, for one written by hand
    const nested = SmartAccount.nested(Signer.Signer.of({} as never), { name: "Mine" });
    expectTypeOf({ ...account, ...nested }).toExtend<SmartAccount.SmartAccount>();
    expectTypeOf(nested.signMessage("0x")).toEqualTypeOf<
      Effect.Effect<Hex.Hex, Signer.Rejected | Signer.Error>
    >();
    expectTypeOf(nested.signMessage).parameter(0).toEqualTypeOf<Hex.Hex>();
    // the owners of an account are the passkeys to leave out, as they are
    expectTypeOf(
      Passkey.create({ name: "Ada", exclude: [credential, Address.zero, "id"] }),
    ).toEqualTypeOf<
      Effect.Effect<
        Passkey.Credential,
        Passkey.Exists | Signer.Rejected | Signer.Error,
        Passkey.Passkey
      >
    >();
    // one that may have to delegate signs an authorization, and one that is delegated does not
    expectTypeOf(SmartAccount.simple7702()).toEqualTypeOf<
      Effect.Effect<SmartAccount.SmartAccount, Signer.Error, Signer.Signer | Signer.Authorizer>
    >();
    const own = { address: account.address, encode: account.encodeCalls } as Delegation.Delegate;
    const mine = SmartAccount.eip7702(own, { entryPoint: EntryPoint.v09 });
    expectTypeOf(mine).toEqualTypeOf<ReturnType<typeof SmartAccount.simple7702>>();
    // @ts-expect-error a contract obeys one entry point, and nobody can guess which
    void (() => SmartAccount.eip7702(own));
    expectTypeOf(SmartAccount.simple7702Delegated()).toEqualTypeOf<
      Effect.Effect<SmartAccount.SmartAccount, Signer.Error, Signer.Signer>
    >();
  });

  it("a signer says what it still needs: a bundler and a node, and a paymaster when it is sponsored", () => {
    const signer = SmartAccount.signer(SmartAccount.coinbase());
    expectTypeOf(signer).toEqualTypeOf<
      Layer.Layer<Sends, Signer.Error, Signer.Digests | Network>
    >();
    const sponsored = SmartAccount.sponsored(SmartAccount.coinbase(), { firstNonceKey: 1n });
    expectTypeOf(sponsored).toEqualTypeOf<
      Layer.Layer<Sends, Signer.Error, Signer.Digests | Paymaster.Paymaster | Network>
    >();
    // an account written as a value needs nothing more
    expectTypeOf(SmartAccount.signer(Effect.succeed(account))).toEqualTypeOf<
      Layer.Layer<Sends, Signer.Error, Network>
    >();
    // and what it is made from fails as it did
    const read = {} as Effect.Effect<SmartAccount.SmartAccount, "no account", "a service">;
    expectTypeOf(SmartAccount.signer(read)).toEqualTypeOf<
      Layer.Layer<Sends, "no account" | Signer.Error, "a service" | Network>
    >();
  });

  it("a wallet owns no Coinbase account: it signs no hash", () => {
    const Mine = SmartAccount.signer(SmartAccount.coinbase());
    const over = <R>(owner: Layer.Layer<R, Signer.Error>) => Layer.provide(Mine, owner);
    void (over(key) satisfies Layer.Layer<Sends, Signer.Error, Network>);
    void (over(SignOnly.privateKey(secret)) satisfies Layer.Layer<Sends, Signer.Error, Network>);
    // @ts-expect-error a wallet gives no `Signer.Digests`, which is still needed
    void (over(wallet) satisfies Layer.Layer<Sends, Signer.Error, Network>);
  });

  it("the steps of a send are typed as they fail", () => {
    type Prepared<E = never> =
      | UserOperation.Refused
      | Tx.Reverted<E>
      | Signer.Error
      | Abi.Error
      | Tx.Unsupported
      | Transport.Error;
    const prepared = UserOperation.prepare(account, [call], { gas: { callGasLimit: 1n } });
    expectTypeOf(prepared).toEqualTypeOf<
      Effect.Effect<UserOperation.Unsigned, Prepared, Network>
    >();
    expectTypeOf(UserOperation.prepareSponsored(account, [call])).toEqualTypeOf<
      Effect.Effect<UserOperation.Unsigned, Prepared, Paymaster.Paymaster | Network>
    >();
    // with the errors that the calls declare, as `Tx.send`
    const paid = UserOperation.prepare(account, [call, Mine.payOut(1n)]);
    expectTypeOf(paid).toEqualTypeOf<
      Effect.Effect<UserOperation.Unsigned, Prepared<InsufficientBalance>, Network>
    >();
    expectTypeOf(UserOperation.sign(account, operation)).toEqualTypeOf<
      Effect.Effect<
        UserOperation.UserOperation,
        Signer.Rejected | Signer.Error | Abi.Error,
        Bundler.Bundler
      >
    >();
    expectTypeOf(UserOperation.pending(operation, { entryPoint, chainId: 1 })).toEqualTypeOf<
      Effect.Effect<Tx.Handle, Abi.Error>
    >();
    expectTypeOf(UserOperation.send({} as Tx.Pending)).toEqualTypeOf<
      Effect.Effect<
        Tx.Handle,
        UserOperation.Refused | Signer.Error | Abi.Error | Transport.Error,
        Bundler.Bundler | Transport.Transport
      >
    >();
    // nobody signed it: it is not one that is sent
    // @ts-expect-error an operation without a signature
    void UserOperation.pending({} as UserOperation.Unsigned, { entryPoint, chainId: 1 });
  });

  it("an account of one's own is an object, whose parts are typed", () => {
    const signed: Effect.Effect<Hex.Hex> = Effect.succeed("0x");
    const mine: SmartAccount.SmartAccount = {
      address: Address.zero,
      entryPoint,
      encodeCalls: (calls) => {
        expectTypeOf(calls).toEqualTypeOf<ReadonlyArray<SmartAccount.Execution>>();
        return Effect.succeed("0x");
      },
      stubSignature: "0x",
      signUserOperation: ({ hash }) => {
        expectTypeOf(hash).toEqualTypeOf<Hash.Hash>();
        return signed;
      },
      signMessage: () => signed,
      signTypedData: () => signed,
    };
    void mine;
  });
});
