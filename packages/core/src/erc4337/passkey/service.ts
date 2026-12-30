/** The service of the passkeys of a person. */
import { Context, type Effect } from "effect";
import type * as Hex from "../../primitives/Hex.ts";
import type { SignerError, SignerRejected } from "../../signer/errors.ts";
import type { PasskeyExists } from "./exists.ts";
import type { Assertion, CreateOptions, Credential, PickOptions } from "../Passkey.ts";

/**
 * What makes passkeys and has them sign: the browser, or an authenticator of your own. A person
 * may refuse either, which is a `Signer.Rejected`.
 */
export class Passkey extends Context.Service<
  Passkey,
  {
    readonly create: (
      options: CreateOptions,
    ) => Effect.Effect<Credential, PasskeyExists | SignerRejected | SignerError>;
    /** Has the person pick one of the passkeys they made for this domain. */
    readonly pick: (
      options: PickOptions,
    ) => Effect.Effect<Pick<Credential, "id" | "rpId">, SignerRejected | SignerError>;
    /** Has a passkey sign 32 bytes: the challenge of a WebAuthn assertion. */
    readonly sign: (
      credential: Credential,
      challenge: Hex.Hex,
    ) => Effect.Effect<Assertion, SignerRejected | SignerError>;
  }
>()("@ethect/core/erc4337/Passkey") {}
