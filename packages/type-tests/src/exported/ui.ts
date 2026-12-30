/** The wallet interface in the exports of a library: its layers, what it says, and a component around it. */
import { Address } from "@ethect/core";
import { WalletAccount, WalletButton, WalletList, WalletUi } from "@ethect/ui";
import { en } from "@ethect/ui/locales";
import { Effect, Schema, Stream } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

export const tag = WalletUi.element({ profile: WalletUi.ens, locales: [en] });
export const layer = WalletUi.layer();
export const asked = <R>(options: WalletUi.ElementOptions<R>) => WalletUi.element(options);

export const connect = WalletUi.connect;
export const account = Effect.map(WalletUi.connect, ({ accounts: [first] }) => first);
export const open = WalletUi.open;
export const connection = Stream.map(WalletUi.changes, (state) => state.connection);
export const waiting = Stream.map(WalletUi.changes, (state) => state.waiting);
export const failure = Stream.map(WalletUi.changes, ({ picked }) => picked?.failure);
export const networks = Stream.map(WalletUi.changes, (state) => state.networks);
export const profile = Stream.map(WalletUi.changes, (state) => state.profile);
export const service = WalletUi.WalletUi.use((ui) => ui.get);

export const paid = WalletUi.GetBalance.invalidate();
export const balanceOf = (address: Address.Address) =>
  WalletUi.GetBalance.changes({ address, chainId: 1 });
export const canOf = (wallet: string, address: Address.Address) =>
  WalletUi.GetCapabilities.get({ wallet, address, chainId: 1 });
export class Pay extends Command.Service<Pay>()("exported/Pay", {
  invalidates: () => [WalletUi.GetBalance],
}) {}
export const PaymentDef = Html.component({
  name: "Payment",
  props: Schema.Struct({ payer: Address.wireSchema }),
  model: Schema.Null,
  message: UiSchema.TaggedEnum({ ClickedPay: {} }),
  queries: {
    balance: {
      query: WalletUi.GetBalance,
      args: ({ props }) => ({ address: props.payer, chainId: 1 }),
    },
  },
});

export const Button = WalletButton;
export const HeaderDef = Html.component({
  name: "Header",
  props: Schema.Struct({ title: Schema.String }),
  model: Schema.Struct({ isPicking: Schema.Boolean }),
  message: UiSchema.TaggedEnum({ Closed: {} }),
});
export const Header = HeaderDef.make({
  init: () => ({ isPicking: true }),
  update: { Closed: ($) => $.evolve({ isPicking: false }) },
  view: (h, { isPicking }) =>
    h.header(
      WalletButton(h, {}),
      WalletAccount(h, {}),
      isPicking &&
        WalletList(h, {
          onEmit: {
            Connected: () => ({ _tag: "Closed" }) as const,
            RequestedClose: () => ({ _tag: "Closed" }) as const,
            RequestedBack: () => undefined,
          },
        }),
    ),
});
