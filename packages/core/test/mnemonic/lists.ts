/** The ten word lists, each with the reference implementation's and the file of the BIP. */
import { wordlist as czechWords } from "@scure/bip39/wordlists/czech.js";
import { wordlist as englishWords } from "@scure/bip39/wordlists/english.js";
import { wordlist as frenchWords } from "@scure/bip39/wordlists/french.js";
import { wordlist as italianWords } from "@scure/bip39/wordlists/italian.js";
import { wordlist as japaneseWords } from "@scure/bip39/wordlists/japanese.js";
import { wordlist as koreanWords } from "@scure/bip39/wordlists/korean.js";
import { wordlist as portugueseWords } from "@scure/bip39/wordlists/portuguese.js";
import { wordlist as simplifiedChineseWords } from "@scure/bip39/wordlists/simplified-chinese.js";
import { wordlist as spanishWords } from "@scure/bip39/wordlists/spanish.js";
import { wordlist as traditionalChineseWords } from "@scure/bip39/wordlists/traditional-chinese.js";
import type { Mnemonic } from "../../src/mnemonic.ts";
import { czech } from "../../src/mnemonic/wordlists/czech.ts";
import { english } from "../../src/mnemonic/wordlists/english.ts";
import { french } from "../../src/mnemonic/wordlists/french.ts";
import { italian } from "../../src/mnemonic/wordlists/italian.ts";
import { japanese } from "../../src/mnemonic/wordlists/japanese.ts";
import { korean } from "../../src/mnemonic/wordlists/korean.ts";
import { portuguese } from "../../src/mnemonic/wordlists/portuguese.ts";
import { simplifiedChinese } from "../../src/mnemonic/wordlists/simplifiedChinese.ts";
import { spanish } from "../../src/mnemonic/wordlists/spanish.ts";
import { traditionalChinese } from "../../src/mnemonic/wordlists/traditionalChinese.ts";

export interface List {
  readonly wordlist: Mnemonic.Wordlist;
  /** The same list, as `@scure/bip39` has it. */
  readonly scure: Array<string>;
  /** The name of its file in the BIP, without `.txt`. */
  readonly file: string;
  /** The SHA-256 of that file, at commit 79c931ea252c154f3afee2e2ca2c174f329e97cc of the BIPs. */
  readonly sha256: string;
}

const list = (
  wordlist: Mnemonic.Wordlist,
  scure: Array<string>,
  file: string,
  sha256: string,
): List => ({ wordlist, scure, file, sha256 });

export const lists: ReadonlyArray<List> = [
  list(
    czech,
    czechWords,
    "czech",
    "7e80e161c3e93d9554c2efb78d4e3cebf8fc727e9c52e03b83b94406bdcc95fc",
  ),
  list(
    english,
    englishWords,
    "english",
    "2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda",
  ),
  list(
    french,
    frenchWords,
    "french",
    "ebc3959ab7801a1df6bac4fa7d970652f1df76b683cd2f4003c941c63d517e59",
  ),
  list(
    italian,
    italianWords,
    "italian",
    "d392c49fdb700a24cd1fceb237c1f65dcc128f6b34a8aacb58b59384b5c648c2",
  ),
  list(
    japanese,
    japaneseWords,
    "japanese",
    "2eed0aef492291e061633d7ad8117f1a2b03eb80a29d0e4e3117ac2528d05ffd",
  ),
  list(
    korean,
    koreanWords,
    "korean",
    "9e95f86c167de88f450f0aaf89e87f6624a57f973c67b516e338e8e8b8897f60",
  ),
  list(
    portuguese,
    portugueseWords,
    "portuguese",
    "2685e9c194c82ae67e10ba59d9ea5345a23dc093e92276fc5361f6667d79cd3f",
  ),
  list(
    simplifiedChinese,
    simplifiedChineseWords,
    "chinese_simplified",
    "5c5942792bd8340cb8b27cd592f1015edf56a8c5b26276ee18a482428e7c5726",
  ),
  list(
    spanish,
    spanishWords,
    "spanish",
    "46846a5a0139d1e3cb77293e521c2865f7bcdb82c44e8d0a06a2cd0ecba48c0b",
  ),
  list(
    traditionalChinese,
    traditionalChineseWords,
    "chinese_traditional",
    "417b26b3d8500a4ae3d59717d7011952db6fc2fb84b807f3f94ac734e89c1b5f",
  ),
];
