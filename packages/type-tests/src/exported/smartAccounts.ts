/**
 * Smart accounts. The signers that own them, the transports of their services and the errors of
 * their operations are of modules this file does not import.
 */
import {
  Bundler,
  EntryPoint,
  Passkey,
  Paymaster,
  SmartAccount,
  UserOperation,
} from "@ethect/core/erc4337";

type Chain<R> = Parameters<typeof Bundler.layer<R>>[0];
type Account = SmartAccount.SmartAccount;
type Calls = Parameters<typeof UserOperation.prepare>[1];

export const coinbase = SmartAccount.coinbase();
export const passkeyOf = (credential: Passkey.Credential) =>
  SmartAccount.coinbasePasskey(credential);
export const upgraded = SmartAccount.simple7702();
export const delegated = SmartAccount.simple7702Delegated({ version: "0.9" });
export const ownOf = (delegate: Parameters<typeof SmartAccount.eip7702>[0]) =>
  SmartAccount.eip7702(delegate, { entryPoint: EntryPoint.v09 });
export const signer = SmartAccount.signer(SmartAccount.coinbase());
export const sponsored = SmartAccount.sponsored(SmartAccount.simple7702());
export const signerOf = <E, R>(account: Parameters<typeof SmartAccount.signer<E, R>>[0]) =>
  SmartAccount.signer(account);
type Nested = Parameters<typeof SmartAccount.nested>;
export const nestedOf = (signer: Nested[0], domain: Nested[1]) =>
  SmartAccount.nested(signer, domain);
export const nestedHash = SmartAccount.hashNestedMessage({}, "0x");

export const bundlerOf = <R>(chain: Chain<R>) => Bundler.layer(chain);
export const cheap = <R>(chain: Chain<R>) => Bundler.layer(chain, { fees: Bundler.nodeFees });
export const paymasterOf = <R>(chain: Chain<R>) =>
  Paymaster.layer(chain, { context: { policy: "example" } });
export const fees = [Bundler.pimlicoFees, Bundler.rundlerFees, Bundler.nodeFees];

export const passkey = Passkey.create({ name: "Ada" });
export const picked = Passkey.pick({ rpId: "example.com" });
export const browser = Passkey.browser;
export const stored = Passkey.Credential;

export const prepare = (account: Account, calls: Calls) => UserOperation.prepare(account, calls);
export const paidFor = (account: Account, calls: Calls) =>
  UserOperation.prepareSponsored(account, calls);
export const steps = {
  sign: UserOperation.sign,
  send: UserOperation.send,
  hash: UserOperation.hash,
  typedData: UserOperation.typedData,
  pack: UserOperation.pack,
  unpack: UserOperation.unpack,
  logs: UserOperation.logs,
  refused: UserOperation.reasonOf,
};

export const entryPoint = EntryPoint.Contract(EntryPoint.v08.address);
export const depositOf = (account: Account) => entryPoint.balanceOf(account.address);
export const bundle = (options: EntryPoint.HandleOptions) => EntryPoint.handleOps(options);
export const definitions = EntryPoint.Contract;
