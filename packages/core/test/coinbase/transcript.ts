import { readFileSync } from "node:fs";

/**
 * What `@base-org/account` 2.6.0 and a popup said to each other, recorded by
 * `fixtures/coinbase/record.ts`.
 */
export interface Entry {
  /** What the app asked the provider, and what it got. */
  readonly app?: { readonly method: string; readonly params?: unknown };
  readonly answered?:
    | { readonly value: unknown }
    | { readonly error: { readonly code: number; readonly message: string } };
  readonly event?: string;
  readonly payload?: unknown;
  readonly open?: { readonly url: string; readonly name: string; readonly features: string };
  /** What each side posted, and what was sealed in it. */
  readonly page?: any;
  readonly popup?: any;
  readonly sealed?: unknown;
  /** A POST to a node. */
  readonly node?: { readonly url: string; readonly body: any };
}

interface Transcript {
  readonly keys: Record<"page" | "wallet", { readonly private: string; readonly public: string }>;
  readonly entries: ReadonlyArray<Entry>;
}

const file = new URL("../fixtures/coinbase/transcript.json", import.meta.url);

/** The transcript, its bytes and its dates as they were posted. */
export const { entries, keys } = JSON.parse(
  readFileSync(file, "utf8"),
  (_key, value: Record<string, string> | null) => {
    if (typeof value !== "object" || value === null) return value;
    const { $buffer, $bytes, $date } = value;
    if ($bytes !== undefined) return new Uint8Array(Buffer.from($bytes, "hex"));
    if ($buffer !== undefined) return new Uint8Array(Buffer.from($buffer, "hex")).buffer;
    return $date === undefined ? value : new Date($date);
  },
) as Transcript;
