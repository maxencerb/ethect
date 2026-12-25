/**
 * The programs behind the sizes on the pages of the documentation. Each export is a program:
 * `pages.ts` bundles it alone, so nothing runs or is built outside of a function here. Those
 * that the suite has in `programs/` are read from there.
 */
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import {
  Address,
  Connection,
  type Hex,
  Signature,
  Signer,
  SignOnly,
  Transport,
  Tx,
  Wallets,
} from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Mnemonic } from "@ethect/core/mnemonic";
import { english } from "@ethect/core/mnemonic/english";
import { Eth } from "@ethect/core/rpc";
import { Siwe } from "@ethect/core/siwe";
import { ACCOUNT, KEY, MESSAGE, TO, URL, WSS } from "./constants.ts";

// One `eth_getBalance` over HTTP, with something around the transport.

const balance = (layer: Layer.Layer<Transport.Transport, unknown, never>) =>
  Eth.getBalance(Address.makeUnsafe(ACCOUNT), "latest").pipe(
    Effect.provide(layer),
    Effect.runPromise,
  );

const wrap = () => Transport.wrap({ request: (request, next) => next(request) });
const wrapSubscriptions = () =>
  Transport.wrapSubscriptions({ subscribe: (params, next) => next(params) });

const http = () => mainnet.pipe(Transport.http(URL));

export const httpAlone = () =>
  balance(Transport.bare(http()).pipe(Layer.provide(FetchHttpClient.layer)));
export const httpFallback = () =>
  balance(
    Transport.bare(
      mainnet.pipe(Transport.fallback([Transport.http(URL), Transport.http(`${URL}/2`)])),
    ).pipe(Layer.provide(FetchHttpClient.layer)),
  );
export const httpWrap = () =>
  balance(Transport.bare(http().pipe(wrap())).pipe(Layer.provide(FetchHttpClient.layer)));
export const httpMeasured = () =>
  balance(
    Transport.bare(http().pipe(Transport.measured)).pipe(Layer.provide(FetchHttpClient.layer)),
  );
export const httpWrapSubscriptions = () =>
  balance(
    Transport.bare(http().pipe(wrapSubscriptions())).pipe(Layer.provide(FetchHttpClient.layer)),
  );
export const httpMeasuredSubscriptions = () =>
  balance(
    Transport.bare(http().pipe(Transport.measuredSubscriptions)).pipe(
      Layer.provide(FetchHttpClient.layer),
    ),
  );

// The same request over a WebSocket.

const ws = () => mainnet.pipe(Transport.webSocket(WSS));

export const socketAlone = () =>
  balance(Transport.bare(ws()).pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal)));
export const socketWrapSubscriptions = () =>
  balance(
    Transport.bare(ws().pipe(wrapSubscriptions())).pipe(
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
    ),
  );
export const socketMeasuredSubscriptions = () =>
  balance(
    Transport.bare(ws().pipe(Transport.measuredSubscriptions)).pipe(
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
    ),
  );

// One message signed with a key that could send.

const node = () => Transport.layer(http()).pipe(Layer.provide(FetchHttpClient.layer));
const signed = (signer: Layer.Layer<Signer.Signer, unknown, never>) =>
  Signer.signMessage(MESSAGE).pipe(Effect.provide(signer), Effect.runPromise);

export const signerPrivateKey = () => signed(Signer.privateKey(Redacted.make(KEY)));

// A transfer, signed with a key, then with a seed phrase, then with a word list named as well.

const sent = (signer: Layer.Layer<Signer.Signer | Signer.Sender, unknown, never>) =>
  Tx.send({ to: Address.makeUnsafe(TO), value: 1n }).pipe(
    Effect.provide(Layer.merge(signer, node())),
    Effect.runPromise,
  );
const phrase = (words: Mnemonic.Wordlist) =>
  Layer.unwrap(
    Effect.map(Mnemonic.make(Redacted.make(MESSAGE), words), (it) => Mnemonic.signer(it)),
  );

export const sendPrivateKey = () => sent(Signer.privateKey(Redacted.make(KEY)));
export const sendMnemonic = (words: Mnemonic.Wordlist) => sent(phrase(words));
export const sendMnemonicEnglish = () => sent(phrase(english));

// A page with a wallet: it connects one, signs a message with it, signs in with it.

const options = { domain: "app.example.com", uri: URL, chainId: 1, nonce: "0123456789abcdef" };
const connections = () => Connection.layer().pipe(Layer.provideMerge(Wallets.browser));
const connected = () => SignOnly.connected().pipe(Layer.provideMerge(connections()));

export const pageConnects = (wallet: Wallets.Wallet) =>
  Connection.connect(wallet).pipe(Effect.provide(connections()), Effect.runPromise);
export const pageConnectsBySiwe = (wallet: Wallets.Wallet) =>
  Siwe.connect(wallet, options).pipe(Effect.provide(connections()), Effect.runPromise);
export const pageSigns = (wallet: Wallets.Wallet) =>
  Connection.connect(wallet).pipe(
    Effect.andThen(Signer.signMessage(MESSAGE)),
    Effect.provide(connected()),
    Effect.runPromise,
  );
export const pageSignsAndSignsIn = (wallet: Wallets.Wallet) =>
  Connection.connect(wallet).pipe(
    Effect.andThen(Signer.signMessage(MESSAGE)),
    Effect.andThen(Siwe.signIn(options)),
    Effect.provide(connected()),
    Effect.runPromise,
  );
export const pageSignsAndConnectsBySiwe = (wallet: Wallets.Wallet) =>
  Siwe.connect(wallet, options).pipe(
    Effect.andThen(Signer.signMessage(MESSAGE)),
    Effect.provide(connected()),
    Effect.runPromise,
  );

// A server that verifies a message, then one that also verifies a sign-in.

const verified = (signature: Hex.Hex) =>
  Signature.verifyMessage({ address: Address.makeUnsafe(ACCOUNT), message: MESSAGE, signature });

export const serverVerifies = (signature: Hex.Hex) =>
  verified(signature).pipe(Effect.provide(node()), Effect.runPromise);
export const serverVerifiesSiwe = (signature: Hex.Hex, body: Siwe.Signed) =>
  Siwe.nonce.pipe(
    Effect.andThen(verified(signature)),
    Effect.andThen(Siwe.verify(body, { domain: options.domain })),
    Effect.provide(Layer.merge(Siwe.Nonces.memory(), node())),
    Effect.runPromise,
  );
