/**
 * ENS on a node, from its real bytecode: the registry, the name wrapper, the public resolver and
 * the Universal Resolver of `@ensdomains/ens-contracts`, and two contracts of ENSv2, from
 * `ensdomains/contracts-v2`. Both are MIT: the notices are in the file, with where each contract
 * was taken from.
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { Effect } from "effect";
import { bytesToHex, encodeAbiParameters, parseAbiParameters } from "viem";
import { labelhash, packetToBytes } from "viem/ens";
import { Abi, Address, type Call, Fn, Hex, Signer, Tx } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { TestSigner } from "../../src/testing.ts";
import { deploy } from "../harness/deploy.ts";

type Codes<Name extends string> = Readonly<Record<Name, Hex.Hex>>;

const {
  v1: { creation },
  v2: { runtime },
} = JSON.parse(
  gunzipSync(
    readFileSync(new URL("../fixtures/ens/contracts.json.gz", import.meta.url)),
  ).toString(),
) as {
  readonly v1: {
    readonly creation: Codes<
      | "BatchGatewayProvider"
      | "ENSRegistry"
      | "NameWrapper"
      | "PublicResolver"
      | "ReverseRegistrar"
      | "UniversalResolver"
    >;
  };
  readonly v2: { readonly runtime: Codes<"ENSV1Resolver" | "PermissionedResolver"> };
};

/** What deploys code that is known once deployed: it copies what follows itself, and returns it. */
const deploying = (code: Hex.Hex) => ({
  creation:
    `0x61${(code.length / 2 - 1).toString(16).padStart(4, "0")}80600a3d393df3${code.slice(2)}` as const,
});

export const Registry = Abi.parse([
  "function owner(bytes32 node) view returns (address)",
  "function setOwner(bytes32 node, address owner)",
  "function setSubnodeOwner(bytes32 node, bytes32 label, address owner) returns (bytes32)",
  "function setResolver(bytes32 node, address resolver)",
  "function setApprovalForAll(address operator, bool approved)",
]);

export const Wrapper = Abi.parse([
  "function wrap(bytes name, address wrappedOwner, address resolver)",
  "function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes data)",
]);

/** Sends calls as one of the node's accounts. */
export const as = (account: Address.Address) => (calls: ReadonlyArray<Call.Call<any, any>>) =>
  Tx.send(calls).pipe(Tx.from(account), Effect.provide(TestSigner.layer()));

/** ENS on the node, with `eth` in the hands of its first account. */
export const ens = Effect.gen(function* () {
  const admin = yield* Signer.address;
  const registry = yield* deploy({ creation: creation.ENSRegistry });
  const reverse = yield* deploy({ creation: creation.ReverseRegistrar }, registry);

  /** Gives `label` under `parent` to an account. */
  const give = (parent: string, label: string, owner: Address.Address) =>
    Effect.gen(function* () {
      const node = yield* Ens.namehash(parent);
      const hash = labelhash(label);
      return yield* Tx.send(Registry(registry).setSubnodeOwner(node, hash, owner));
    });
  // the resolver and the wrapper claim their reverse names as they are deployed
  yield* give("", "reverse", admin);
  yield* give("reverse", "addr", reverse);
  yield* give("", "eth", admin);

  const wrapper = yield* deploy(
    { creation: creation.NameWrapper },
    registry,
    // no registrar, and no metadata: no name of a test is one it registered
    Address.zero,
    Address.zero,
  );
  const publicResolver = yield* deploy(
    { creation: creation.PublicResolver },
    registry,
    wrapper,
    Address.zero,
    Address.zero,
  );
  const universal = yield* deploy(
    { creation: creation.UniversalResolver },
    admin,
    registry,
    Address.zero,
  );
  return { registry, wrapper, publicResolver, universal, give };
}).pipe(Effect.provide(TestSigner.layer()));

/** A name as DNS writes it, by viem. */
export const packet = (name: string): Hex.Hex => bytesToHex(packetToBytes(name));

const Permissioned = Abi.parse([
  "struct Grant { address account; uint256 roleBitmap; }",
  "function initialize(Grant[] grants, bytes[] calls)",
  "function grantSetterRoles(bytes setter, address account)",
]);

/** The roles of a resolver of ENSv2 that let an account write. */
export const SET_ADDRESS = 1n << 0n;
export const SET_TEXT = 1n << 4n;

/** The same roles, and the right to give them to others. */
export const withAdmin = (roles: bigint): bigint => roles | (roles << 128n);

/** The call that lets an account write one record of a name of ENSv2: the one that `write` writes. */
export const letWrite = (write: Call.Write<unknown, unknown>, account: Address.Address) =>
  Effect.map(Fn.encodeCall(write.data), (data) =>
    Permissioned(write.to).grantSetterRoles(data, account),
  );

/** A resolver of ENSv2, on which an account may write text records and addresses. */
export const permissioned = (account: Address.Address, roleBitmap = SET_ADDRESS | SET_TEXT) =>
  Effect.gen(function* () {
    const resolver = yield* deploy(deploying(runtime.PermissionedResolver));
    // for every name it serves
    const grant = { account, roleBitmap };
    yield* Tx.send(Permissioned(resolver).initialize([grant], []));
    return resolver;
  }).pipe(Effect.provide(TestSigner.layer()));

/**
 * The relay ENSv2 gives as the resolver of every name of ENSv1. The addresses it was deployed
 * with are in its code: they are changed for those of the test.
 */
export const relayTo = (registry: Address.Address) =>
  Effect.gen(function* () {
    const owner = yield* Signer.address;
    const provider = yield* deploy({
      creation: Hex.concat([
        creation.BatchGatewayProvider,
        encodeAbiParameters(parseAbiParameters("address, string[]"), [owner, []]),
      ]),
    });
    const code = runtime.ENSV1Resolver.replaceAll(
      "00000000000c2e074ec69a0dfb2997ba6c7d2e1e",
      registry.slice(2),
    ).replaceAll("d1e3fac3837b85437530b8b5244e4def43219c04", provider.slice(2)) as Hex.Hex;
    return yield* deploy(deploying(code));
  }).pipe(Effect.provide(TestSigner.layer()));
