/** The service of the passkeys of a person. */
import { Context, type Effect } from "effect";
import type * as Hex from "../../primitives/Hex.ts";
import type { SignerError, SignerRejected } from "../../signer/errors.ts";
import type { Assertion, CreateOptions, Credential } from "../Passkey.ts";

/**
 * What makes passkeys and has them sign: the browser, or an authenticator of your own. A person
 * may refuse either, which is a `Signer.Rejected`.
 */
export class Passkey extends Context.Service<
  Passkey,
  {
    readonly create: (
      options: CreateOptions,
    ) => Effect.Effect<Credential, SignerRejected | SignerError>;
    /** Has a passkey sign 32 bytes: the challenge of a WebAuthn assertion. */
    readonly sign: (
      credential: Credential,
      challenge: Hex.Hex,
    ) => Effect.Effect<Assertion, SignerRejected | SignerError>;
  }
>()("@ethect/core/erc4337/Passkey") {}
