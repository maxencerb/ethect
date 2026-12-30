/**
 * The passkeys of a browser (WebAuthn).
 *
 * ```text
 * create   navigator.credentials.create    a passkey of the P-256 curve, kept by the device or the
 *                                          account of the person. Its public key comes once, here
 * pick     navigator.credentials.get       the browser lists the passkeys it has for the domain. What
 *                                          the one that is picked signs is not looked at
 * sign     navigator.credentials.get       the challenge is signed inside the JSON the browser
 *                                          makes, beside the origin of the page
 * ```
 */
import { Effect, Layer, Predicate, Result } from "effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Bytes from "../../crypto/bytes.ts";
import { typed } from "../../internal/quoted.ts";
import * as Hex from "../../primitives/Hex.ts";
import { SignerError, SignerRejected } from "../../signer/errors.ts";
import { oneDomain } from "./excluded.ts";
import { exists, type PasskeyExists } from "./exists.ts";
import { Passkey } from "./service.ts";
import { publicKeyIn, publicKeyOf, scalarsOf } from "./webauthn.ts";

const failed = (message: string) => new SignerError({ reason: { _tag: "Unknown" }, message });

/** ES256 in COSE: ECDSA on the P-256 curve, the one that contracts check. */
const ES256 = -7;

/** A browser answers the same to a person who cancels and to one who waits too long. */
const rejected = (what: string) =>
  new SignerRejected({ message: `No passkey was ${what}: the person canceled, or took too long` });

const bytesOf = (buffer: ArrayBuffer) => new Uint8Array(buffer);

/**
 * Asks the browser for a credential. A server has none, and neither has a page without HTTPS.
 * `others` are the errors, by the name a browser gives them, that mean something for this request.
 */
const asked = <Response extends AuthenticatorResponse, E = never>(
  what: "made" | "picked" | "used",
  request: (credentials: CredentialsContainer, signal: AbortSignal) => Promise<Credential | null>,
  others: { readonly [name: string]: () => E } = {},
): Effect.Effect<
  { readonly id: string; readonly response: Response },
  E | SignerRejected | SignerError
> =>
  Effect.suspend(() => {
    const credentials = globalThis.navigator?.credentials;
    if (credentials === undefined) {
      return Effect.fail(
        failed("There are no passkeys here: they need a browser, and a page over HTTPS"),
      );
    }
    return Effect.tryPromise({
      // a program that gives up closes the dialog
      try: (signal) => request(credentials, signal),
      catch: (error) => {
        const name = Predicate.hasProperty(error, "name") ? String(error.name) : "";
        if (name === "NotAllowedError") return rejected(what);
        if (Object.hasOwn(others, name)) return others[name]!();
        return failed(
          `No passkey was ${what}: ${error instanceof globalThis.Error ? error.message : String(error)}`,
        );
      },
    }).pipe(
      Effect.flatMap((credential) =>
        credential === null
          ? Effect.fail(rejected(what))
          : Effect.succeed(credential as PublicKeyCredential & { readonly response: Response }),
      ),
    );
  });

/** A passkey by its id, as the browser is told of one. */
const known = (id: string): Effect.Effect<PublicKeyCredentialDescriptor, SignerError> =>
  Effect.fromResult(
    Result.mapBoth(Base64Url.decode(id), {
      onSuccess: (bytes) => ({ type: "public-key", id: new Uint8Array(bytes) }),
      onFailure: () =>
        failed(`The id of a passkey is in base64 for URLs, and this one is not: ${typed(id)}`),
    }),
  );

/** Bytes nobody has seen: another passkey, and not one that takes the place of a first one. */
const random = () => crypto.getRandomValues(new Uint8Array(32));

/**
 * The passkeys of the browser. Each function shows the person the dialog of the browser, which
 * wants a click to have led to it.
 */
export const browser: Layer.Layer<Passkey> = Layer.succeed(Passkey)({
  create: Effect.fnUntraced(function* ({ name, app, rpId, exclude = [] }) {
    const excludeCredentials = yield* Effect.forEach(exclude, (one) =>
      known(Predicate.isString(one) ? one : one.id),
    );
    // a server has no page: it is told so below
    yield* oneDomain(globalThis.location?.hostname ?? "", rpId, exclude);
    const { id, response } = yield* asked<AuthenticatorAttestationResponse, PasskeyExists>(
      "made",
      (credentials, signal) =>
        credentials.create({
          signal,
          publicKey: {
            rp: {
              name: app ?? globalThis.location.hostname,
              ...(rpId !== undefined && { id: rpId }),
            },
            user: { id: random(), name, displayName: name },
            // nobody checks the attestation: the account is made from the public key itself
            challenge: random(),
            pubKeyCredParams: [{ type: "public-key", alg: ES256 }],
            excludeCredentials,
            authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
          },
        }),
      // what a browser says of one of `excludeCredentials`, once the person agreed
      { InvalidStateError: exists },
    );
    const spki = response.getPublicKey?.();
    const publicKey = spki
      ? publicKeyOf(bytesOf(spki))
      : publicKeyIn(bytesOf(response.attestationObject));
    if (publicKey === undefined) {
      return yield* failed("The browser made a passkey, and says no public key of the P-256 curve");
    }
    return { id, publicKey, ...(rpId !== undefined && { rpId }) };
  }),
  pick: ({ rpId }) =>
    asked("picked", (credentials, signal) =>
      credentials.get({
        signal,
        // nobody reads the signature: which passkey it is is all that is asked
        publicKey: {
          challenge: random(),
          userVerification: "required",
          ...(rpId !== undefined && { rpId }),
        },
      }),
    ).pipe(Effect.map(({ id }) => ({ id, ...(rpId !== undefined && { rpId }) }))),
  sign: Effect.fnUntraced(function* ({ id, rpId }, challenge) {
    const passkey = yield* known(id);
    const { response } = yield* asked<AuthenticatorAssertionResponse>(
      "used",
      (credentials, signal) =>
        credentials.get({
          signal,
          publicKey: {
            challenge: Bytes.fromDigits(challenge, 2) as Uint8Array<ArrayBuffer>,
            allowCredentials: [passkey],
            userVerification: "required",
            ...(rpId !== undefined && { rpId }),
          },
        }),
    );
    const scalars = scalarsOf(bytesOf(response.signature));
    if (scalars === undefined) {
      return yield* failed("The passkey answered with bytes that are no signature");
    }
    return {
      authenticatorData: Hex.fromBytes(bytesOf(response.authenticatorData)),
      clientDataJson: new TextDecoder().decode(response.clientDataJSON),
      ...scalars,
    };
  }),
});
