/** A page that draws a QR code, for a test that reads it: `qrcode.react` gives the text of the code. */
import { Effect } from "effect";
import type { Siwe } from "@ethect/core/siwe";
import type { Browser } from "../../../core/test/guides/browser.ts";
import { eventually } from "../../../core/test/guides/ethect.ts";

/** What `Login.tsx` of `walletconnect/guides/connect` exports. */
export type Login = (props: {
  readonly nonce: string;
  readonly onSigned: (signed: Siwe.Signed) => void;
}) => ReturnType<Extract<Parameters<Browser["open"]>[number], (props: never) => unknown>>;

/** An edit of the files of a page: see `programs`. */
export const drawn = (code: string) =>
  code.replace(
    `import { QRCodeSVG } from "qrcode.react";`,
    "const QRCodeSVG = ({ value }: { value: string }) => `[${value}]`;",
  );

/** The code the page shows now, if there is one. */
export const shown = (page: Browser) => /\[(wc:[^\]]+)\]/.exec(page.text())?.[1];

/** The same, once there is one. */
export const code = (page: Browser) =>
  Effect.map(
    eventually(() => shown(page) !== undefined),
    () => shown(page)!,
  );
