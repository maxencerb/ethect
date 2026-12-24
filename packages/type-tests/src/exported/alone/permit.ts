/** A permit alone: the modules `Permit` and `Erc2612` by their own paths, and never `@ethect/core`. */
import * as Erc2612 from "@ethect/core/Erc2612";
import * as Permit from "@ethect/core/Permit";

export const { nonces, permit, eip712Domain } = Erc2612;
export const token = Erc2612.Erc2612;
export const { prepare, sign, call } = Permit;
export const data = (signed: Permit.Signed) => Permit.typedData(signed);
