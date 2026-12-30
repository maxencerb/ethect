/**
 * Passkeys for tests: keys of the P-256 curve held in memory, that sign what a browser would have
 * signed. No dialog opens, and the test says what the person answers.
 *
 * Unlike a browser, they are of one layer, they need no HTTPS, and a domain that many people share is
 * taken when it has a dot: `co.uk`.
 */
import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { Effect, Layer } from "effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Bytes from "../crypto/bytes.ts";
import type { Credential } from "../erc4337/Passkey.ts";
import { oneDomain } from "../erc4337/passkey/excluded.ts";
import { exists, type PasskeyExists } from "../erc4337/passkey/exists.ts";
import { Passkey } from "../erc4337/passkey/service.ts";
import * as Hex from "../primitives/Hex.ts";
import { SignerError, SignerRejected } from "../signer/errors.ts";

/** What the person of a test does. */
export interface Options {
  /** What they answer to each dialog. Default: yes. */
  readonly approve?: (request: {
    readonly kind: "create" | "pick" | "sign";
    /** The passkey that is picked, or that signs. Absent when one is made. */
    readonly credential?: Credential;
  }) => boolean;
  /** The page the passkeys sign on. Default `"https://example.com"`. */
  readonly origin?: string;
}

const utf8 = new TextEncoder();

const rejected = (message: string) => Effect.fail(new SignerRejected({ message }));

/**
 * Passkeys that a test holds. They are gone with the layer, as those of a browser that was
 * cleared: a credential of another layer signs nothing here.
 *
 * ```text
 * service   gives Passkey.Passkey
 * RPC       none
 * ```
 */
export const layer = ({
  approve = () => true,
  origin = "https://example.com",
}: Options = {}): Layer.Layer<Passkey> =>
  Layer.sync(Passkey, () => {
    const { hostname } = new URL(origin);
    /** A browser gives a page the passkeys of its domain, and of those above it. */
    const onPage = <A, E>(
      rpId: string | undefined,
      asked: () => Effect.Effect<A, E>,
    ): Effect.Effect<A, E | SignerError> =>
      Effect.suspend((): Effect.Effect<A, E | SignerError> =>
        rpId === undefined ||
        rpId === hostname ||
        // a domain with no dot is nobody's own, as `com`
        (rpId.includes(".") && hostname.endsWith(`.${rpId}`))
          ? asked()
          : Effect.fail(
              new SignerError({
                reason: { _tag: "Unknown" },
                message: `The page at ${hostname} has no passkeys of ${rpId}`,
              }),
            ),
      );
    /** The key of each passkey, and the one domain it signs for. */
    const keys = new Map<string, { readonly secretKey: Uint8Array; readonly domain: string }>();
    const made: Array<Credential> = [];
    return {
      create: ({ rpId, exclude = [] }) =>
        Effect.andThen(
          oneDomain(hostname, rpId, exclude),
          onPage(rpId, (): Effect.Effect<Credential, PasskeyExists | SignerRejected> => {
            if (!approve({ kind: "create" })) return rejected("The person of the test said no");
            const isHere = exclude.some((one) => {
              const kept = keys.get(typeof one === "string" ? one : one.id);
              return kept?.domain === (rpId ?? hostname);
            });
            if (isHere) return Effect.fail(exists());
            const { secretKey, publicKey } = p256.keygen();
            const point = p256.Point.fromBytes(publicKey).toBytes(false);
            const id = Base64Url.encode(sha256(point).subarray(0, 16));
            keys.set(id, { secretKey, domain: rpId ?? hostname });
            const credential: Credential = {
              id,
              publicKey: Hex.fromBytes(point.subarray(1)),
              ...(rpId !== undefined && { rpId }),
            };
            made.push(credential);
            return Effect.succeed(credential);
          }),
        ),
      pick: ({ rpId }) =>
        onPage(rpId, () => {
          const credential = made.findLast((one) => (one.rpId ?? hostname) === (rpId ?? hostname));
          // a browser says it as it says no
          if (credential === undefined) return rejected("There is no passkey to pick");
          if (!approve({ kind: "pick", credential })) {
            return rejected("The person of the test said no");
          }
          return Effect.succeed({ id: credential.id, ...(rpId !== undefined && { rpId }) });
        }),
      sign: (credential, challenge) =>
        onPage(credential.rpId, () => {
          const kept = keys.get(credential.id);
          if (kept === undefined) {
            return rejected(`This TestPasskey never made the passkey ${credential.id}`);
          }
          const domain = credential.rpId ?? hostname;
          if (domain !== kept.domain) {
            // a browser finds none, and says it as it says no
            return rejected(
              `No passkey was used: the person canceled, or took too long. This one is of ${kept.domain}, and was asked for with the \`rpId\` ${domain}`,
            );
          }
          if (!approve({ kind: "sign", credential })) {
            return rejected("The person of the test said no");
          }
          const clientDataJson = JSON.stringify({
            type: "webauthn.get",
            challenge: Base64Url.encode(Bytes.fromDigits(challenge, 2)),
            origin,
            crossOrigin: false,
          });
          const authenticatorData = Bytes.concat([
            sha256(utf8.encode(domain)),
            // the person was there, and showed who they are; then how many times the key signed
            Uint8Array.of(0b101, 0, 0, 0, 0),
          ]);
          const { r, s } = p256.Signature.fromBytes(
            p256.sign(
              Bytes.concat([authenticatorData, sha256(utf8.encode(clientDataJson))]),
              kept.secretKey,
              { lowS: false },
            ),
          );
          return Effect.succeed({
            authenticatorData: Hex.fromBytes(authenticatorData),
            clientDataJson,
            r,
            s,
          });
        }),
    };
  });
