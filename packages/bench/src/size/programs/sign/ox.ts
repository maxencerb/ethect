import { Hex, PersonalMessage, Secp256k1, Signature, TypedData } from "ox";
import { MESSAGE, KEY, PERMIT } from "../constants.ts";

const message = Signature.toHex(
  Secp256k1.sign({
    payload: PersonalMessage.getSignPayload(Hex.fromString(MESSAGE)),
    privateKey: KEY,
  }),
);
const typed = Signature.toHex(
  Secp256k1.sign({ payload: TypedData.getSignPayload(PERMIT), privateKey: KEY }),
);
console.log({ message, typed });
