/**
 * The link that opens a wallet's app on a code: `link("https://wallet.example", uri)`. On a phone
 * there is nothing to scan with: the app shows this link in place of the code. `wallet` is the
 * wallet's own address, `"https://wallet.example"` or `"wallet://"`, which its site gives.
 */
export const link = (wallet: string, uri: string): string =>
  `${wallet.endsWith("/") ? wallet : `${wallet}/`}wc?uri=${encodeURIComponent(uri)}`;
