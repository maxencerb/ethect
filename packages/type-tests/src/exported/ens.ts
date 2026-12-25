/**
 * The names. The transport they need, what they fail with and the address they give are of
 * modules this file does not import.
 */
import { Tx } from "@ethect/core";
import { Ens } from "@ethect/core/ens";
import { Effect } from "effect";

export const layer = Ens.layer();
export const withGateways = Ens.layer({ gateways: { ipfs: "https://ipfs.example" } });
export const account = Ens.lookup("vitalik.eth");
export const address = Ens.address("vitalik.eth");
export const onBase = Ens.address("vitalik.eth", { chainId: 8453 });
export const text = Ens.text("vitalik.eth", "url");
export const avatar = Ens.avatar("vitalik.eth");
export const resolver = Ens.resolver("vitalik.eth");
export const records = Ens.records("vitalik.eth");
export const written = Effect.flatMap(records, (found) => Tx.send(found.setText("url", "x")));
export const calls = Effect.map(records, (found) => [
  found.setText("url", "x"),
  found.setAddress(found.resolver),
  ...found.set({ text: { url: "x" } }),
]);
export const mine = (user: Parameters<typeof Ens.canWrite>[1]) => Ens.canWrite("vitalik.eth", user);
export const several = Effect.flatMap(records, (found) => Tx.send(found.set({ text: { a: "x" } })));
export const denied = Ens.EACUnauthorizedAccountRoles;
export const spelled = Ens.normalize("Vitalik.ETH");
export const node = Ens.namehash("Vitalik.ETH");
export const nameOf = (user: Parameters<typeof Ens.name>[0]) => Ens.name(user);
export const lookups = {
  address: Ens.address,
  name: Ens.name,
  text: Ens.text,
  avatar: Ens.avatar,
  resolver: Ens.resolver,
};
