/**
 * The sizes written on the pages of the documentation, to copy there: installation, signing,
 * mnemonic and sign-in. A row that adds is a program minus the one it is compared with.
 *
 *   vpx src/size/pages.ts
 */
import { join } from "node:path";
import { bundle, type Bundler, type Size } from "./bundle.ts";
import type * as Pages from "./pages.programs.ts";
import { here } from "./programs.ts";

const ENTRY = "pages-entry";

/** A program of `pages.programs.ts`, bundled alone. */
const page = (name: keyof typeof Pages): Promise<Size> =>
  bundle("rolldown", ENTRY, {
    plugins: [
      {
        name: ENTRY,
        enforce: "pre",
        resolveId: (id) => (id === ENTRY ? `${ENTRY}.js` : null),
        load: (id) =>
          id === `${ENTRY}.js`
            ? `import { ${name} } from ${JSON.stringify(join(here, "pages.programs.ts"))};\nglobalThis.run = ${name};`
            : null,
      },
    ],
  });

/** A program of the suite. */
const suite = (path: string, bundler: Bundler = "rolldown") => bundle(bundler, join(here, path));

type Row = readonly [title: string, program: Promise<Size>, comparedWith?: Promise<Size>];

const http = page("httpAlone");
const socket = page("socketAlone");
const sends = page("sendPrivateKey");
const mnemonic = page("sendMnemonic");
const signs = page("pageSigns");

const tables: Readonly<Record<string, ReadonlyArray<Row>>> = {
  "installation: one eth_getBalance": [
    ["Effect alone", suite("docs/effect.ts")],
    ["Transport.bare", suite("docs/balance-bare.ts")],
    ["Transport.layer", suite("programs/balance/ethect.ts")],
    ["+ Transport.fallback over two URLs", page("httpFallback"), http],
  ],
  "installation: around Transport.http": [
    ["+ Transport.wrap", page("httpWrap"), http],
    ["+ Transport.measured", page("httpMeasured"), http],
    ["+ Transport.wrapSubscriptions", page("httpWrapSubscriptions"), http],
    ["+ Transport.measuredSubscriptions", page("httpMeasuredSubscriptions"), http],
  ],
  "installation: around Transport.webSocket": [
    ["+ Transport.wrapSubscriptions", page("socketWrapSubscriptions"), socket],
    ["+ Transport.measuredSubscriptions", page("socketMeasuredSubscriptions"), socket],
  ],
  "installation: with esbuild": [
    ["Effect alone", suite("docs/effect.ts", "esbuild")],
    ["Transport.bare", suite("docs/balance-bare.ts", "esbuild")],
    ["Transport.bare, by path", suite("docs/balance-bare-paths.ts", "esbuild")],
  ],
  "installation, signing: one Signer.signMessage": [
    ["SignOnly.privateKey", suite("docs/sign-message.ts")],
    ["Signer.privateKey", page("signerPrivateKey")],
  ],
  "installation: a seed phrase, to a program that sends with a key": [
    ["+ Mnemonic.make and Mnemonic.signer", mnemonic, sends],
    ["+ the word list, english", page("sendMnemonicEnglish"), mnemonic],
  ],
  "installation: a whole page": [
    ["on the DOM", suite("docs/page/dom.ts")],
    ["React and react-dom alone", suite("docs/page/react-alone.ts")],
    ["in React", suite("docs/page/react.ts")],
  ],
  "siwe: a sign-in": [
    ["+ Siwe.signIn, to a page that signs", page("pageSignsAndSignsIn"), signs],
    ["+ Siwe.connect, to a page that signs", page("pageSignsAndConnectsBySiwe"), signs],
    ["+ Siwe.connect, to a page that connects", page("pageConnectsBySiwe"), page("pageConnects")],
    [
      "+ Siwe.verify, to a server that verifies",
      page("serverVerifiesSiwe"),
      page("serverVerifies"),
    ],
  ],
};

const kB = (bytes: number) => `${(bytes / 1000).toFixed(1)} kB`;

for (const [title, rows] of Object.entries(tables)) {
  console.log(`\n${title}\n\n| | Minified | Gzipped |\n| --- | --- | --- |`);
  for (const [name, program, comparedWith] of rows) {
    const size = await program;
    const base = (await comparedWith) ?? { min: 0, gzip: 0 };
    console.log(`| ${name} | ${kB(size.min - base.min)} | ${kB(size.gzip - base.gzip)} |`);
  }
}
