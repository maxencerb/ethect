import type { Html } from "effect/ui/html";
import { Headless } from "@ethect/ui";

export const Code = <M>(h: Html.H<M>, code: Headless.WalletCodeProps) =>
  Headless.WalletCode(h, {
    props: code,
    view: (parts) => parts.picture(h.img),
  });
