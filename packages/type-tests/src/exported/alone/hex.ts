/** The bytes a person pasted: what it fails with is named by the module, `Hex.Error`. */
import * as Hex from "@ethect/core/Hex";

export const calldata = (pasted: string) => Hex.toBytes(pasted);
export const note = (data: Hex.Hex) => Hex.toUtf8(data);
