/** Frame transactions alone: each module by its own path, and never `@ethect/core`. */
import * as Frame from "@ethect/core/experimental/Frame";
import * as FrameSigner from "@ethect/core/experimental/FrameSigner";
import * as FrameTx from "@ethect/core/experimental/FrameTx";
import * as Prover from "@ethect/core/experimental/Prover";
import { Effect } from "effect";

type Prepared = Parameters<typeof FrameTx.prepare>[0];
type Called = Parameters<typeof Frame.call>[0];

export const callOf = (call: Called) => Frame.call(call);
export const batchOf = <const Calls extends ReadonlyArray<Called>>(calls: Calls) =>
  Frame.batch(calls);
export const verify = Frame.verify();
export const expiry = Frame.expiry;

export const keyed = (key: Parameters<typeof Prover.privateKey>[0]) => Prover.privateKey(key);
export const elsewhere = Prover.fromSign;

export const prepared = <const Given extends Prepared>(given: Given) => FrameTx.prepare(given);
export const sent = (transaction: FrameTx.Unsigned) =>
  FrameTx.sign(transaction).pipe(Effect.flatMap(FrameTx.submit));
export const checked = <T extends FrameTx.Unsigned | FrameTx.Signed>(transaction: T) =>
  FrameTx.check(transaction);
export const checkedNow = <T extends FrameTx.Unsigned | FrameTx.Signed>(transaction: T) =>
  FrameTx.checkResult(transaction);
export const read = FrameTx.parse("0x06");
export const written = (transaction: FrameTx.Signed) =>
  Effect.all([FrameTx.serialize(transaction), FrameTx.hash(transaction)]);
export const mined = (hash: Parameters<typeof FrameTx.get>[0]) =>
  Effect.all([FrameTx.get(hash), FrameTx.receipt(hash)]);

export const layerOf = (
  key: Parameters<typeof FrameSigner.privateKey>[0],
  options: FrameSigner.Options,
) => FrameSigner.privateKey(key, options);
export const accountOf = <const Account extends FrameSigner.Account>(account: Account) =>
  FrameSigner.make(account);

export class Refused {
  readonly error = new FrameTx.Invalid({ message: "no frame" });
}
