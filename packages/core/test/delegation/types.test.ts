import { describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, type Layer, type Option, Redacted, type Result } from "effect";
import {
  type _,
  Abi,
  Address,
  type Call,
  Delegation,
  Fn,
  type Hash,
  type Hex,
  Signer,
  type Transaction,
  type Transport,
  Tx,
} from "../../src/index.ts";
import type { Authorization, Receipt } from "../../src/rpc.ts";
import { MockProvider } from "../../src/testing.ts";

// Values that are never read: the layers and the effects built from them are never run.
const key = Signer.privateKey(Redacted.make("never read"));
const never = () => Effect.die("never asked");
const wallet = Signer.wallet(MockProvider.make([]));
const device = Signer.make({
  address: Address.zero,
  signTransaction: never,
  signMessage: never,
  signTypedData: never,
});
const authorization = {} as Authorization.Authorization;
type Services = Signer.Signer | Signer.Sender | Signer.Authorizer | Signer.Digests;

// The assertions are checked by `vp check`.
describe("types of delegation", () => {
  it("a signer with a key batches, and is the signer it was", () => {
    const batching = key.pipe(Delegation.batching(Delegation.simple7702));
    expectTypeOf(batching).toEqualTypeOf<Layer.Layer<Services, Signer.Error>>();
    // and one made of several of them, batched once
    const all = Signer.all([key, key]).pipe(Delegation.batching(Delegation.simple7702));
    expectTypeOf(all).toEqualTypeOf<Layer.Layer<Services, Signer.Error>>();
  });

  it("a signer that signs no authorization does not", () => {
    // @ts-expect-error a wallet batches itself, and signs no authorization a program gives it
    void wallet.pipe(Delegation.batching(Delegation.simple7702));
    // @ts-expect-error an account with no `signAuthorization` is no `Authorizer`
    void device.pipe(Delegation.batching(Delegation.simple7702));
  });

  it("a sender of a program may leave out whether it delegates, and answers with a boolean", () => {
    type Sender = Signer.Sender["Service"];
    expectTypeOf<Pick<Sender, "delegates">>().toEqualTypeOf<{
      readonly delegates?: (account: Address.Address) => Effect.Effect<boolean, Signer.Error>;
    }>();
    const { delegates: _delegates, ...without } = {} as Sender;
    expectTypeOf(without).toExtend<Sender>();
    // @ts-expect-error the words of a refusal are those of `submit`: this one says yes or no
    void ({ ...without, delegates: () => Effect.succeed("no") } satisfies Sender);
  });

  it("the verbs that delegate need an Authorizer, and those that read a node alone", () => {
    const sent = Tx.send({ to: Address.zero });
    const delegating = sent.pipe(Tx.delegate(Address.zero));
    expectTypeOf<Effect.Services<typeof delegating>>().toEqualTypeOf<
      Signer.Sender | Signer.Authorizer | Transport.Transport
    >();
    expectTypeOf<Effect.Success<typeof delegating>>().toEqualTypeOf<Receipt.Receipt>();
    expectTypeOf<Effect.Error<typeof delegating>>().toEqualTypeOf<Effect.Error<typeof sent>>();
    expectTypeOf(Delegation.revoke).toEqualTypeOf<
      Effect.Effect<
        Receipt.Receipt,
        Tx.Failure<never>,
        Signer.Sender | Signer.Authorizer | Transport.Transport
      >
    >();
    expectTypeOf(Delegation.set(Address.zero)).toEqualTypeOf<typeof Delegation.revoke>();
    const onWallet = Delegation.revoke.pipe(Effect.provide(wallet));
    expectTypeOf<Effect.Services<typeof onWallet>>().toEqualTypeOf<
      Signer.Authorizer | Transport.Transport
    >();

    expectTypeOf(Delegation.get(Address.zero)).toEqualTypeOf<
      Effect.Effect<Option.Option<Address.Address>, Transport.Error, Transport.Transport>
    >();
    // @ts-expect-error options that name no contract check nothing
    void Delegation.check(authorization, {});
    // @ts-expect-error `Effect.forEach` gives an index: (each) => Delegation.check(each)
    void Effect.forEach([authorization], Delegation.check);
    expectTypeOf(Delegation.check(authorization)).toEqualTypeOf<
      Effect.Effect<Address.Address, Delegation.Skipped | Transport.Error, Transport.Transport>
    >();
  });

  it("what reads bytes needs nothing", () => {
    const unsigned = { chainId: 1, address: Address.zero, nonce: 0 };
    type Failure = Transaction.Error;
    expectTypeOf(Delegation.digest(unsigned)).toEqualTypeOf<Effect.Effect<Hash.Hash, Failure>>();
    expectTypeOf(Delegation.digestResult(unsigned)).toEqualTypeOf<
      Result.Result<Hash.Hash, Failure>
    >();
    expectTypeOf(Delegation.fromCode).returns.toEqualTypeOf<Option.Option<Address.Address>>();
    expectTypeOf(Delegation.toCode).returns.toEqualTypeOf<Hex.Hex>();
  });

  it("a delegate of one's own is an address and an encoding", () => {
    const run = Fn.nonpayable<[calls: _]>()("run", {
      inputs: [Abi.array(Abi.struct({ to: Abi.address, value: Abi.uint256, data: Abi.bytes }))],
    });
    // each call has its `to`, as a function takes it
    const own: Delegation.Delegate = {
      address: Address.zero,
      encode: (calls) => Fn.encodeCall(run(calls)),
    };
    expectTypeOf(own.encode).parameter(0).toEqualTypeOf<ReadonlyArray<Delegation.Execution>>();
    expectTypeOf(Delegation.batching).toBeCallableWith(own);
    // it may fail to write what it is given. The ones of the library take what `Call.encode` gives,
    // and fail for a deployment
    expectTypeOf(own.encode).returns.toEqualTypeOf<Effect.Effect<Hex.Hex, Abi.Error>>();
    for (const { encode } of [Delegation.simple7702, Delegation.erc7821(Address.zero)]) {
      expectTypeOf(encode).returns.toEqualTypeOf<Effect.Effect<Hex.Hex, Abi.Error>>();
      expectTypeOf(encode).parameter(0).toEqualTypeOf<ReadonlyArray<Call.Encoded>>();
    }
    // bytes beside the calls are for a contract of ERC-7821 that one names
    const { encode, encodeBatches } = Delegation.erc7821(Address.zero);
    expectTypeOf(encode).toBeCallableWith([], { opData: "0x12" });
    expectTypeOf(encodeBatches).toBeCallableWith([{ calls: [] }, { calls: [], opData: "0x12" }]);
    // @ts-expect-error bytes, and no text
    void encode([], { opData: "12" });
    // @ts-expect-error this contract reads none
    void Delegation.simple7702.encode([], { opData: "0x12" });
    // @ts-expect-error `Effect.forEach` gives an index
    void Effect.forEach([[]], encode);
    const batching = key.pipe(Delegation.batching(own));
    expectTypeOf(batching).toEqualTypeOf<Layer.Layer<Services, Signer.Error>>();
  });
});
