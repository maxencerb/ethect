// Most of the other programs in one, over HTTP: primitives, ABI, reads, a multicall, logs,
// a send, two signatures and an ENS lookup.
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Erc20, Ev, Hash, Signer, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Ens } from "@ethect/core/ens";
import { Eth } from "@ethect/core/rpc";
import { ACCOUNT_LOWER, KEY, MESSAGE, PERMIT, TO, TOKENS, URL, USDC } from "../constants.ts";

const USDC_ADDRESS = Address.makeUnsafe(USDC);
const usdc = Erc20.at(USDC_ADDRESS);

const program = Effect.gen(function* () {
  const user = Address.makeUnsafe(ACCOUNT_LOWER);
  const checksum = Address.checksum(user);
  const digest = Hash.keccak256Utf8(MESSAGE);
  const data = yield* Call.encode(usdc.balanceOf(user));
  const balance = yield* Eth.getBalance(user, "latest");
  const tokens = yield* usdc.balanceOf(user);
  const balances = yield* Call.all(
    TOKENS.map((token) => Erc20.at(Address.makeUnsafe(token)).balanceOf(user)),
  );
  const head = yield* Call.blockNumber;
  const transfers = yield* Ev.logs(Erc20.ev.Transfer, {
    address: USDC_ADDRESS,
    fromBlock: head - 100n,
  });
  const vitalik = yield* Ens.address("vitalik.eth");
  const message = yield* Signer.signMessage(MESSAGE);
  const typed = yield* Signer.signTypedData(PERMIT);
  const receipt = yield* Tx.send(Call.make({ to: Address.makeUnsafe(TO), value: 1n }));
  return {
    checksum,
    digest,
    data,
    balance,
    tokens,
    balances,
    transfers: transfers.length,
    vitalik,
    message,
    typed,
    block: receipt.blockNumber,
  };
});

const Node = Transport.layer(mainnet.pipe(Transport.http(URL)));
const Script = Layer.mergeAll(
  Node,
  Signer.privateKey(Redacted.make(KEY)),
  Ens.layer().pipe(Layer.provide(Node)),
).pipe(Layer.provide(FetchHttpClient.layer));

void program.pipe(Effect.provide(Script), Effect.runPromise).then(console.log);
