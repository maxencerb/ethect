/** What the tests of delegation share: the contracts an account delegates to, and what a node says. */
import { Effect, type Option } from "effect";
import {
  type Address,
  Delegation,
  type Hash,
  type Hex,
  Transport,
  type Tx,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Token, Vault } from "../contract/definitions.ts";
import { basic, simple7702 } from "../fixtures/delegates.ts";
import * as Chain from "../harness/chain.ts";
import { Alice } from "../signer/local/kit.ts";
import { setup } from "../tx/kit.ts";

/** A signer over the key of anvil's first account, that sends several calls as one transaction. */
export const Batching = Alice.pipe(Delegation.batching(Delegation.simple7702));

/** Solady's executor, as the delegate of ERC-7821. */
export const Basic = Delegation.erc7821(basic.address);

/** The contracts at the addresses they have on a public chain: a new anvil has none. */
export const deployed = Effect.forEach([simple7702, basic], ({ address, code }) =>
  Anvil.setCode(address, code),
);

/** A token, a vault that takes 100 at most, and the contracts accounts delegate to. */
export const chain = Effect.tap(setup, () => deployed);

/** An approval and a deposit of as much: the second call needs the first. */
export const deposit = ({ token, vault, alice }: Effect.Success<typeof setup>, assets: bigint) =>
  [
    { to: token, data: Token.approve(vault, assets) },
    { to: vault, data: Vault.deposit(assets, alice) },
  ] as const;

/** Every request with its params, by its method. */
export const paramsOf = (
  requests: ReadonlyArray<{ readonly method: string; readonly params: Transport.Params }>,
  method: string,
) =>
  requests
    .filter((request) => request.method === method)
    .map((request) => request.params as ReadonlyArray<unknown>);

/** A transaction that carries authorizations, as the node has it. */
export interface Delegated {
  readonly type: string;
  readonly nonce: number;
  readonly to: Address.Address;
  readonly input: Hex.Hex;
  readonly authorizationList?: ReadonlyArray<{
    readonly address: Address.Address;
    readonly chainId: bigint;
    readonly nonce: bigint;
  }>;
}

/** The transactions that were sent, as the node has them. */
export const found = (pending: Tx.Transactions) =>
  Effect.forEach(pending.hashes, (hash) =>
    Effect.map(Eth.getTransactionByHash(hash), (sent) => sent as unknown as Delegated),
  );

/** What an account delegates to, or `undefined`. */
export const delegateOf = (account: Address.Address) =>
  Effect.map(Delegation.get(account), (delegate: Option.Option<Address.Address>) =>
    delegate._tag === "Some" ? delegate.value : undefined,
  );

/**
 * A node that has each transaction in its block before it answers. Anvil keeps the one after a
 * transaction that delegates in its queue for ever, when it comes before that block.
 */
export const oneByOne = Effect.updateService(Transport.Transport, (inner) =>
  Transport.Transport.of({
    request: (method, params) =>
      method === "eth_sendRawTransaction"
        ? Effect.tap(inner.request(method, params), (hash) =>
            Chain.mined(hash as Hash.Hash).pipe(
              Effect.provideService(Transport.Transport, inner),
              Effect.orDie,
            ),
          )
        : inner.request(method, params),
  }),
);

type Ask = Transport.Transport["Service"]["request"];

/** Changes what the node answers. */
export const answering = (change: (ask: Ask) => (method: string, params: any) => any) =>
  Effect.updateService(Transport.Transport, (inner) =>
    Transport.Transport.of({ request: change(inner.request) as Ask }),
  );
