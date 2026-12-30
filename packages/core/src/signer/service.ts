/**
 * The services of a signer. `Signer` signs: messages and typed data. `Sender` sends:
 * transactions, through the node or the wallet. `Authorizer` signs that an account runs the code
 * of a contract (EIP-7702), and `Digests` signs any 32 bytes. A local key provides the four, a
 * wallet the first two, and a signer of the `SignOnly` module does not provide `Sender`. Sending
 * is written against `Sender`, and knows no wallet and no key.
 */
import { Context, Effect, Layer, type Scope } from "effect";
import type * as Call from "../call/Call.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Authorization from "../rpc/shapes/chain/Authorization.ts";
import type * as WalletCapabilities from "../rpc/shapes/wallet/WalletCapabilities.ts";
import type * as Transport from "../transport/service.ts";
import type { TxLost, TxPartial, TxUnsupported } from "../tx/errors.ts";
import type * as Tx from "../tx/Tx.ts";
import type { SignerRejected, SignerError } from "./errors.ts";
import type * as Estimate from "./Estimate.ts";
import type { Capabilities, Signed, TypedData, UnsignedAuthorization } from "./Signer.ts";

// Declared in the file of their module, `Signer`.
export type { Capabilities, Signed, TypedData, UnsignedAuthorization } from "./Signer.ts";

/** Service: what signs. The accounts it holds, and their signatures of messages and typed data. */
export class Signer extends Context.Service<
  Signer,
  {
    readonly accounts: Effect.Effect<ReadonlyArray<Address.Address>, SignerError>;
    readonly signMessage: (
      account: Address.Address,
      message: Hex.Hex,
    ) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
    readonly signTypedData: (
      account: Address.Address,
      data: TypedData,
    ) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
  }
>()("@ethect/core/Signer") {}

/**
 * Service: what sends. The accounts it sends from, what it can do on a chain, and its transactions.
 * Its accounts are its own: what sends is not always what signs. A smart account sends from its own
 * address, and its owner's key signs for it.
 */
export class Sender extends Context.Service<
  Sender,
  {
    readonly accounts: Effect.Effect<ReadonlyArray<Address.Address>, SignerError>;
    readonly capabilities: (
      account: Address.Address,
      chainId: number,
    ) => Effect.Effect<Capabilities, SignerError>;
    /**
     * Whether the transactions of an account are signed here, and handed to `onSigned` before they
     * leave. A signer that sends what it signs by itself, such as a wallet, leaves it out: a send
     * that asks for `onSigned` then fails with `Tx.Unsupported`, and nothing is asked of it.
     */
    readonly signsHere?: (account: Address.Address) => Effect.Effect<boolean, SignerError>;
    /**
     * Whether this signer holds both maxima of a send for an account: `submit` and
     * `signTransaction` then read `maxGasPrice` and `maxFee`, and sign nothing above them. A signer
     * whose fees somebody else picks, such as a wallet, leaves it out: a send with either of them then
     * fails with `Tx.Unsupported`, and nothing is asked of it.
     */
    readonly capsFees?: (account: Address.Address) => Effect.Effect<boolean, SignerError>;
    /**
     * Whether an account can take the code of a contract as it sends: `submit` reads `delegate`, and
     * `signTransaction` the `authorizationList` of its fields. A signer that leaves it out does not:
     * `Tx.delegate`, `Delegation.set` and `Delegation.revoke` then fail with `Tx.Unsupported`, and
     * nothing is asked of it.
     */
    readonly delegates?: (account: Address.Address) => Effect.Effect<boolean, SignerError>;
    /**
     * Signs the calls as one and hands them to the network. Calls arrive encoded: a signer never
     * sees an ABI.
     *
     * A failure says that nothing was sent, but for two: `Tx.Partial`, a part was, and `Tx.Lost`,
     * nobody can say. A signer that was not answered fails with `Tx.Lost`, reason `Unanswered`.
     * One that is interrupted by the `timeout` of a send is taken to have sent them.
     */
    readonly submit: (request: {
      readonly calls: ReadonlyArray<Call.Encoded>;
      readonly atomic: boolean;
      readonly from: Address.Address;
      readonly chainId: number;
      readonly id?: string;
      readonly capabilities?: WalletCapabilities.Request;
      readonly fields?: Tx.Fields | ReadonlyArray<Tx.Fields>;
      /**
       * The most to pay for a unit of gas, tip included, in wei. When the base fee is above it, or a
       * fee of `fields`, nothing is signed: `SignerError` `GasPriceTooHigh`. Given only to a signer
       * that `capsFees`.
       */
      readonly maxGasPrice?: bigint;
      /**
       * The most that all of the request takes in fees, in wei: the gas limit of each transaction
       * at its cap, its blobs, and what is sent beside them. The caps that are picked here are
       * lowered to what fits, down to the base fee. When it does not fit, or what `fields` set does
       * not, nothing is signed: `SignerError` `FeeTooHigh`. Given only to a signer that `capsFees`.
       */
      readonly maxFee?: bigint;
      /**
       * The contract whose code the account takes in the first transaction (EIP-7702), as
       * `Tx.delegate` asks. `authorize` signs it for a nonce: the one the account has when the
       * chain reads the authorization, so one more than the nonce of a transaction the account
       * sends itself. Given only to a signer that `delegates`. Asked all the same, one that cannot do
       * it fails with `Tx.Unsupported`: the chain says nothing of what it is not given.
       */
      readonly delegate?: {
        readonly address: Address.Address;
        readonly authorize: (
          nonce: number,
        ) => Effect.Effect<Authorization.Authorization, SignerRejected | SignerError>;
      };
      /**
       * Run with each transaction once it is signed, and before its bytes leave. When it fails,
       * they never do, and that is the failure. Given only to a signer that `signsHere`. `call` is
       * the place among `calls` of the one it makes, or of the first of them.
       */
      readonly onSigned?: (signed: Signed, call: number) => Effect.Effect<void, SignerError>;
    }) => Effect.Effect<
      Tx.Pending,
      | SignerRejected
      | TxUnsupported
      | TxPartial
      | TxLost
      | Estimate.Reverted
      | SignerError
      | Transport.Error,
      Transport.Transport
    >;
    /**
     * Sends a call at the nonce of `fields`, in place of what was sent there, and gives its hash.
     * `undefined`: nothing was sent, since the nonce is used. `replaces` is what may wait at that
     * nonce, each as the `contents` of a pending. A signer that knows of something else there
     * sends nothing either.
     *
     * `Tx.speedUp` and `Tx.cancel` ask for it. A signer that does not decide the nonce of its
     * transactions, such as a wallet, fails with `Tx.Unsupported`, reason `Replacement`: a call
     * sent at another nonce would be made twice.
     */
    readonly replace: (request: {
      readonly call: Call.Encoded;
      readonly from: Address.Address;
      readonly chainId: number;
      readonly fields: Tx.Fields & { readonly nonce: number; readonly gas: bigint };
      readonly replaces: ReadonlyArray<Hash.Hash>;
      /** As that of `submit`, for the one call. */
      readonly onSigned?: (signed: Signed) => Effect.Effect<void, SignerError>;
    }) => Effect.Effect<
      Hash.Hash | undefined,
      SignerRejected | TxUnsupported | SignerError | Transport.Error,
      Transport.Transport
    >;
    /** Where a handle this signer gave stands. */
    readonly status: (
      handle: Tx.Handle,
    ) => Effect.Effect<Tx.Handle.Status, SignerError, Transport.Transport>;
    readonly signTransaction: (
      account: Address.Address,
      call: Call.Encoded,
      fields: Tx.Fields,
      /** As those of `submit`. */
      maxima?: Tx.Maxima,
    ) => Effect.Effect<
      Signed,
      SignerRejected | TxUnsupported | SignerError | Transport.Error,
      Transport.Transport
    >;
  }
>()("@ethect/core/Signer/Sender") {}

/**
 * Service: what signs that an account runs the code of a contract (EIP-7702): a key, or what signs
 * with one. A wallet does not provide it, since none signs an authorization a page suggests: a
 * program that needs one does not compile with a wallet.
 */
export class Authorizer extends Context.Service<
  Authorizer,
  {
    readonly accounts: Effect.Effect<ReadonlyArray<Address.Address>, SignerError>;
    readonly signAuthorization: (
      account: Address.Address,
      authorization: UnsignedAuthorization,
    ) => Effect.Effect<Authorization.Authorization, SignerRejected | SignerError>;
  }
>()("@ethect/core/Signer/Authorizer") {}

/**
 * Service: what signs 32 bytes as they are: a local key, a KMS. A contract that checks the
 * signature of a hash needs it, as a smart account that hashes its operations its own way. No
 * wallet gives it: a wallet signs what it can show, a message or typed data.
 */
export class Digests extends Context.Service<
  Digests,
  {
    readonly accounts: Effect.Effect<ReadonlyArray<Address.Address>, SignerError>;
    /** The signature of `digest`, `r ‖ s ‖ v` in 65 bytes. */
    readonly signDigest: (
      account: Address.Address,
      digest: Hash.Hash,
    ) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
  }
>()("@ethect/core/Signer/Digests") {}

/** The two services of a signer that signs and sends, built together. */
export interface Both {
  readonly signer: Signer["Service"];
  readonly sender: Sender["Service"];
}

/** The three services of a signer that authorizes too. */
export interface Three extends Both {
  readonly authorizer: Authorizer["Service"];
}

/** A layer of both services, from what builds them together. */
export const both = <E, R>(
  build: Effect.Effect<Both, E, R>,
): Layer.Layer<Signer | Sender, E, Exclude<R, Scope.Scope>> =>
  Layer.effectContext(
    Effect.map(build, ({ signer, sender }) =>
      Context.add(Context.make(Signer, signer), Sender, sender),
    ),
  );

/** A layer of the three services, from what builds them together. */
export const three = <E, R>(
  build: Effect.Effect<Three, E, R>,
): Layer.Layer<Signer | Sender | Authorizer, E, Exclude<R, Scope.Scope>> =>
  Layer.effectContext(
    Effect.map(build, ({ signer, sender, authorizer }) =>
      Context.make(Signer, signer).pipe(
        Context.add(Sender, sender),
        Context.add(Authorizer, authorizer),
      ),
    ),
  );
