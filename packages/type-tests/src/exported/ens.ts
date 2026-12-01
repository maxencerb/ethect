/**
 * The names. The transport they need, what they fail with and the address they give are of
 * modules this file does not import.
 */
import { Ens } from "@ethect/core/ens";

export const layer = Ens.layer();
export const withGateways = Ens.layer({ gateways: { ipfs: "https://ipfs.example" } });
export const address = Ens.address("vitalik.eth");
export const onBase = Ens.address("vitalik.eth", { chainId: 8453 });
export const text = Ens.text("vitalik.eth", "url");
export const avatar = Ens.avatar("vitalik.eth");
export const nameOf = (user: Parameters<typeof Ens.name>[0]) => Ens.name(user);
export const lookups = { address: Ens.address, name: Ens.name, text: Ens.text, avatar: Ens.avatar };
