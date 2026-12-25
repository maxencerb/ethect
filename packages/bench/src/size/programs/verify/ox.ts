import { Hex, PersonalMessage, Secp256k1, Signature } from "ox";
import { MESSAGE, SIGNATURE } from "../../constants.ts";

const payload = PersonalMessage.getSignPayload(Hex.fromString(MESSAGE));
console.log(Secp256k1.recoverAddress({ payload, signature: Signature.fromHex(SIGNATURE) }));
