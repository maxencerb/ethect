import type { App } from "../client/app.ts";

/**
 * Trust Wallet. Its link is a scheme: on a phone without the app, nothing opens. The address over
 * `https` that Trust writes in its guide opens the site of Trust, and not the app.
 */
export const trust: App = {
  id: "com.trustwallet.app",
  name: "Trust Wallet",
  icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 28 28'%3E%3Cpath fill='%23fff' d='M0 0h28v28H0z'/%3E%3Cpath fill='%230500FF' d='M6 7.583 13.53 5v17.882C8.15 20.498 6 15.928 6 13.345V7.583Z'/%3E%3Cpath fill='url(%23a)' d='M22 7.583 13.53 5v17.882c6.05-2.384 8.47-6.954 8.47-9.537V7.583Z'/%3E%3Cdefs%3E%3ClinearGradient id='a' x1='19.768' x2='14.072' y1='3.753' y2='22.853' gradientUnits='userSpaceOnUse'%3E%3Cstop offset='.02' stop-color='%2300F'/%3E%3Cstop offset='.08' stop-color='%230094FF'/%3E%3Cstop offset='.16' stop-color='%2348FF91'/%3E%3Cstop offset='.42' stop-color='%230094FF'/%3E%3Cstop offset='.68' stop-color='%230038FF'/%3E%3Cstop offset='.9' stop-color='%230500FF'/%3E%3C/linearGradient%3E%3C/defs%3E%3C/svg%3E",
  link: "trust://",
  get: {
    ios: "https://apps.apple.com/app/id1288339409",
    android: "https://play.google.com/store/apps/details?id=com.wallet.crypto.trustapp",
    site: "https://trustwallet.com/download",
  },
};
