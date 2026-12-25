/** What a page finds in a browser, in a test: where it is, and the passkeys of a person. */
import { p256 } from "@noble/curves/nist.js";
import { Effect, type Scope } from "effect";
import * as Base64Url from "effect/encoding/Base64Url";
import { vi } from "vite-plus/test";
import { Passkey } from "../../src/erc4337.ts";
import { Hex } from "../../src/index.ts";

const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex.replace("0x", ""), "hex"));

/** What comes before the 64 bytes of a P-256 public key, as `getPublicKey()` gives one. */
const SPKI = "0x3059301306072a8648ce3d020106082a8648ce3d03010703420004";

/**
 * A page at `origin`, whose passkeys are those of the `Passkey` in context, as WebAuthn gives
 * them. It keeps the dialogs it showed. The globals are put back when the scope ends.
 */
export const page = Effect.fnUntraced(function* (
  origin: string,
): Effect.fn.Return<
  { readonly dialogs: ReadonlyArray<"create" | "get"> },
  never,
  Passkey.Passkey | Scope.Scope
> {
  const passkeys = yield* Passkey.Passkey;
  const made = new Map<string, Passkey.Credential>();
  const dialogs: Array<"create" | "get"> = [];
  const credentials = {
    create: async ({ publicKey }: CredentialCreationOptions) => {
      dialogs.push("create");
      const passkey = await Effect.runPromise(passkeys.create({ name: publicKey!.user.name }));
      made.set(passkey.id, passkey);
      const spki = bytes(Hex.concat([SPKI, passkey.publicKey]));
      return { id: passkey.id, response: { getPublicKey: () => spki } };
    },
    get: async ({ publicKey }: CredentialRequestOptions) => {
      dialogs.push("get");
      const { allowCredentials, challenge } = publicKey!;
      // with none named, the person picks: the last one they made
      const id = allowCredentials
        ? Base64Url.encode(allowCredentials[0]!.id as Uint8Array)
        : [...made.keys()].at(-1)!;
      const { authenticatorData, clientDataJson, r, s } = await Effect.runPromise(
        passkeys.sign(made.get(id)!, Hex.fromBytes(challenge as Uint8Array)),
      );
      return {
        id,
        response: {
          authenticatorData: bytes(authenticatorData),
          clientDataJSON: new TextEncoder().encode(clientDataJson),
          signature: new p256.Signature(r, s).toBytes("der"),
        },
      };
    },
  };
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      vi.stubGlobal("location", new URL(origin));
      // React reads which browser it is in
      vi.stubGlobal("navigator", { userAgent: "", credentials });
    }),
    () => Effect.sync(() => vi.unstubAllGlobals()),
  );
  return { dialogs };
});
