/**
 * Connecting and signing in as one prompt, with ERC-7846:
 *
 * ```text
 * wallet_connect, with the capability `signInWithEthereum`
 *   a message signed by the account   it is what is given back
 *   4001                              SignerRejected
 *   anything else                     the wallet has no such method, or left the sign-in out:
 *                                     it is asked again below, with `personal_sign`
 *
 * eth_requestAccounts, eth_chainId    the connection, as `Connection.connect` makes it
 * personal_sign                       only when there is no signature yet: a second prompt
 * ```
 */
import { DateTime, Effect, Option, Result, Schema } from "effect";
import * as Address from "../primitives/Address.ts";
import * as Wallet from "../rpc/namespaces/Wallet.ts";
import type * as Signer from "../signer/Signer.ts";
import * as Signing from "../signer/Signing.ts";
import { refusal } from "../signer/wallet/failures.ts";
import { over } from "../wallets/connection/wallet.ts";
import * as Connection from "../wallets/Connection.ts";
import type * as Wallets from "../wallets/Wallets.ts";
import type { SiweMalformed } from "./errors.ts";
import { make, parseResult } from "./message.ts";
import { signedSchema } from "./signed.ts";
import { signIn } from "./signIn.ts";
import type { Fields, Message, Signed } from "./Siwe.ts";

/** The capability as ERC-7846 writes it: the chain id in hex, and the times as text. */
const capability = (message: Message) => {
  const { chainId, domain, issuedAt, nonce, uri, version } = message;
  const { expirationTime, notBefore, requestId, resources, scheme, statement } = message;
  return {
    version,
    nonce,
    chainId: `0x${chainId.toString(16)}`,
    domain,
    uri,
    issuedAt: DateTime.formatIso(issuedAt),
    ...(scheme === undefined ? {} : { scheme }),
    ...(statement === undefined ? {} : { statement }),
    ...(expirationTime === undefined ? {} : { expirationTime: DateTime.formatIso(expirationTime) }),
    ...(notBefore === undefined ? {} : { notBefore: DateTime.formatIso(notBefore) }),
    ...(requestId === undefined ? {} : { requestId }),
    ...(resources === undefined ? {} : { resources }),
  };
};

const signedOf = Schema.decodeUnknownOption(signedSchema);

/** What the wallet signed as it connected, when it did. Only a refusal is a failure. */
const asked = (message: Message) =>
  Wallet.connect({
    version: "1",
    capabilities: { signInWithEthereum: capability(message) },
  }).pipe(
    Effect.map(({ accounts: [account] }) => signedOf(account?.capabilities?.signInWithEthereum)),
    Effect.catch((error) => {
      const failure = refusal("connect and sign in")(error);
      return failure._tag === "SignerRejected" ? Effect.fail(failure) : Effect.succeedNone;
    }),
  );

/** Whether a wallet signed what it was asked to, for the account the app is now connected to. */
const answers = (signed: Signed, message: Message, account: Address.Address): boolean =>
  Result.match(parseResult(signed.message), {
    onFailure: () => false,
    onSuccess: (read) =>
      read.address === account && read.nonce === message.nonce && read.domain === message.domain,
  });

/**
 * Connects a wallet and signs in, in one prompt when the wallet has ERC-7846,
 * in two when it does not. The app is then connected, as after
 * `Connection.connect`, and the server verifies what is given back.
 *
 * ```text
 * service   Connection
 * wallet    wallet_connect with `signInWithEthereum`, eth_requestAccounts, eth_chainId
 *           personal_sign, when wallet_connect gave no signature
 * ```
 *
 * A user who refuses the second prompt is connected, and not signed in.
 */
export const connect: (
  wallet: Wallets.Wallet,
  fields: Omit<Fields, "address">,
) => Effect.Effect<Signed, SiweMalformed | Signer.Rejected | Signer.Error, Connection.Connection> =
  Effect.fnUntraced(function* (wallet, fields) {
    // Its account is not known yet. What is wrong with the rest is said before any prompt.
    const message = yield* make({ ...fields, address: Address.zero });
    let signed = Option.none<Signed>();
    const { accounts } = yield* Connection.connect({
      ...wallet,
      // Asked as the connection takes the provider: its state is `connecting` for as long.
      provider: Effect.tap(wallet.provider, (provider) =>
        Effect.map(over(provider)(asked(message)), (answer) => {
          signed = answer;
        }),
      ),
    });
    const [address] = accounts;
    if (Option.isSome(signed) && answers(signed.value, message, address)) return signed.value;
    const { issuedAt } = message;
    return yield* Effect.provide(signIn({ ...fields, address, issuedAt }), Signing.connected());
  });
