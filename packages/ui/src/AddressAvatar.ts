import type { Html } from "effect/ui/html";
import type { Address } from "@ethect/core";
import { addressOf } from "./internal/look/icons.ts";
import { landscape } from "./internal/look/landscape.ts";

/**
 * View: the landscape of an account. It is drawn from the address alone, and is the same on every
 * site. Two accounts can have the same one: show the address, or the name, beside it.
 *
 * ```ts
 * AddressAvatar(h, { address, size: 28 })
 * ```
 */
export const AddressAvatar = <M>(
  h: Html.H<M>,
  { address, size = 28 }: { readonly address: Address.Address; readonly size?: number },
) =>
  h.img.attrs({
    src: addressOf(landscape(address)),
    alt: "",
    width: String(size),
    height: String(size),
    style: "border-radius:50%",
  });
