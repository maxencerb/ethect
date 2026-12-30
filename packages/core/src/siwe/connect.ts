/**
 * Connecting and signing in as one prompt, with ERC-7846:
 *
 * ```text
 * wallet_connect, with the capability `signInWithEthereum`
 *   the message, signed               it is what is given back
 *   4001                              SignerRejected
 *   anything else                     the wallet has no such method, or left the sign-in out,
 *                                     or signed another message: it is asked again below
 *
 * eth_requestAccounts, eth_chainId    the connection, as `Connection.connect` makes it
 * personal_sign                       only when there is no signature yet: a second prompt
 *
 * interrupted, or another wallet is picked, at either prompt: the wallet's own `cancel`
 * ```
 */
import { DateTime, Effect, Option, Schema } from "effect";
import * as Address from "../primitives/Address.ts";
import * as Hex from "../primitives/Hex.ts";
import * as Wallet from "../rpc/namespaces/Wallet.ts";
import { refusal } from "../signer/wallet/failures.ts";
import * as Connection from "../wallets/Connection.ts";
import { over } from "../wallets/connection/wallet.ts";
import type * as Wallets from "../wallets/Wallets.ts";
import { make, parse } from "./message.ts";
import { isSignature, Signed } from "./signed.ts";
import type { Failure, Fields, Message } from "./Siwe.ts";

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

const signedOf = Schema.decodeUnknownOption(Signed);

/** What the wallet signed as it connected, when it did. Only a refusal is a failure. */
const asked = (message: Message) =>
  Wallet.connect({
    version: "1",
    capabilities: { signInWithEthereum: capability(message) },
  }).pipe(
    Effect.map(({ accounts: [account] }) => signedOf(account?.capabilities?.signInWithEthereum)),
    Effect.catch((error) =>
      refusal("connect")(error)._tag === "SignerRejected" ? Effect.fail(error) : Effect.succeedNone,
    ),
  );

/**
 * Whether a wallet signed what it was asked to: the same message, whichever way it writes a
 * time. When it was issued is the wallet's to say, unless the app said it.
 */
const isAnswer = Effect.fnUntraced(
  function* ({ message, signature }: Signed, fields: Fields) {
    const read = yield* parse(message);
    const signed = yield* make(read);
    const wanted = yield* make({
      ...fields,
      // a wallet may write the line of a statement when there is none: it says nothing more
      statement: fields.statement ?? (read.statement === "" ? "" : undefined),
      issuedAt: fields.issuedAt ?? read.issuedAt,
    });
    return signed.text === wanted.text && signature !== "0x" && isSignature(signature);
  },
  Effect.catch(() => Effect.succeed(false)),
);

/**
 * Connects a wallet and signs in, in one prompt when the wallet has ERC-7846,
 * in two when it does not. The app is then connected, as after
 * `Connection.connect`, and the server verifies what is given back.
 *
 * ```text
 * service   Connection
 * wallet    wallet_connect with `signInWithEthereum`, eth_requestAccounts, eth_chainId
 *           personal_sign, when wallet_connect did not give this message signed
 * ```
 *
 * A user who refuses the second prompt is connected, and not signed in. The two prompts are one
 * attempt: given up at the second, the wallet takes it away as it does the first.
 */
export const connect: (
  wallet: Wallets.Wallet,
  fields: Omit<Fields, "address">,
) => Effect.Effect<Signed, Failure, Connection.Connection> = Effect.fnUntraced(
  function* (wallet, fields) {
    // Its account is not known yet. What is wrong with the rest is said before any prompt.
    const message = yield* make({ ...fields, address: Address.zero });
    let answer = Option.none<Signed>();
    const accounts = Effect.flatMap(asked(message), (signed) => {
      answer = signed;
      return Wallet.requestAccounts();
    });
    const connection = yield* Connection.Connection;
    const { accounts: given } = yield* connection.connect(wallet, accounts);
    const [address] = given;
    if (Option.isSome(answer) && (yield* isAnswer(answer.value, { ...fields, address }))) {
      return answer.value;
    }
    const { issuedAt } = message;
    return yield* connection.prompt(
      wallet,
      Effect.gen(function* () {
        const { text } = yield* make({ ...fields, address, issuedAt });
        const { provider } = yield* connection.session;
        // Asked of the wallet itself: a signer would bring all it can do into the page.
        const signature = yield* Wallet.personalSign(Hex.fromUtf8(text), address).pipe(
          Effect.mapError(refusal("sign the message")),
          over(provider),
        );
        return { message: text, signature };
      }),
    );
  },
);
