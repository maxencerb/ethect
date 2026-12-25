/** What the tests of a Safe share: its owners, who are anvil's accounts, and a contract to call. */
import { Effect, Layer, Redacted } from "effect";
import {
  Abi,
  type Address,
  Call,
  Contract,
  Err,
  Fn,
  type Hex,
  Signer,
  type _,
} from "../../src/index.ts";
import { Safe } from "../../src/safe.ts";
import { accounts } from "../crypto/keys.ts";

export type Account = (typeof accounts)[number];

/** Five of anvil's accounts. By address they are bob, alice, … : not the order of these names. */
export const [alice, bob, carol, dan, erin] = accounts as [
  Account,
  Account,
  Account,
  Account,
  Account,
];

/** The signer of one of anvil's accounts: it signs, and sends. */
export const signerOf = ({ hex }: Account) => Signer.privateKey(Redacted.make(hex));

/** The signer of a contract account whose key is that of an account of anvil: it signs only. */
export const contractOf = (address: Address.Address, key?: Account) =>
  Layer.succeed(Signer.Signer, {
    accounts: Effect.succeed([address]),
    signMessage: () => Effect.die(new Error("A Safe asks its owners for typed data")),
    signTypedData: (_account, data) =>
      key === undefined
        ? Effect.die(new Error("The owner was asked"))
        : Effect.promise(() => key.viem.signTypedData(data as never) as Promise<Hex.Hex>),
  });

/** A Safe as the signer of a program whose owner is one of anvil's accounts. */
export const safeOf = (safe: Address.Address, owner: Account, options?: Safe.SignerOptions) =>
  Safe.signer(safe, options).pipe(Layer.provide(signerOf(owner)));

/** The signer of an account, and how often it is asked for a signature of typed data. */
export const counted = (account: Account) => {
  const asked: Array<unknown> = [];
  const layer = Layer.effect(Signer.Signer)(
    Effect.map(Signer.Signer, (signer) => ({
      ...signer,
      signTypedData: (address: Address.Address, data: Signer.TypedData) =>
        Effect.suspend(() => {
          asked.push(data);
          return signer.signTypedData(address, data);
        }),
    })),
  ).pipe(Layer.provideMerge(signerOf(account)));
  return { asked, layer };
};

/** Runs an effect as one of anvil's accounts. */
export const as =
  (account: Account) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provide(effect, signerOf(account));

/** `execTransaction` with the signatures a transaction has, for anyone to send by hand. */
export const bytesOf = Effect.fnUntraced(function* ({
  safe,
  fields,
  confirmations,
}: Safe.Transaction) {
  const { to, value, data, operation, safeTxGas, baseGas, gasPrice, gasToken, refundReceiver } =
    fields;
  const call = Safe.Contract(safe).execTransaction(
    to,
    value,
    data,
    operation === "call" ? 0 : 1,
    safeTxGas,
    baseGas,
    gasPrice,
    gasToken,
    refundReceiver,
    yield* Safe.pack(confirmations),
  );
  return (yield* Call.encode(call)).data;
});

/** An address nobody has the key of. */
export const nobody = `0x${"0d".repeat(20)}` as Address.Address;

/** The code of a contract that answers each call with its own calldata. */
export const echo: Hex.Hex = "0x365f5f37365ff3";

/** What `fail` of the probe reverts with. */
export class Failed extends Err.make("Failed", { sender: Abi.address, value: Abi.uint256 }) {}

/** The contract `contracts/test/Probe.sol`, as far as these tests call it. */
export const Probe = Contract.make({
  value: Fn.view()("value", { inputs: [], output: Abi.uint256 }),
  set: Fn.nonpayable<[next: _]>()("set", { inputs: [Abi.uint256], output: Abi.uint256 }),
  fail: Fn.nonpayable()("fail", { inputs: [], errors: [Failed] }),
  pay: Fn.payable()("pay", { inputs: [], output: Abi.uint256 }),
});
