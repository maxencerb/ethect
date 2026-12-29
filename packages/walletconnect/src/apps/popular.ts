import type { App } from "../client/app.ts";
import { binance } from "./binance.ts";
import { bitget } from "./bitget.ts";
import { metaMask } from "./metaMask.ts";
import { okx } from "./okx.ts";
import { rabby } from "./rabby.ts";
import { rainbow } from "./rainbow.ts";
import { trust } from "./trust.ts";
import { zerion } from "./zerion.ts";

/**
 * Those that most people have, to list with no choice of your own: `WalletConnect.apps(popular)`. A
 * page ships the icon of each. To ship fewer, name yours: `WalletConnect.apps([metaMask, rainbow])`.
 */
export const popular: ReadonlyArray<App> = [
  metaMask,
  rabby,
  zerion,
  rainbow,
  trust,
  okx,
  binance,
  bitget,
];
