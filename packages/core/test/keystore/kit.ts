import { createCipheriv, pbkdf2Sync, randomBytes, scryptSync } from "node:crypto";
import { Effect, Redacted } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Hash, Hex, Keystore } from "../../src/index.ts";

/**
 * A key that no other test has, and its address. The test files of a worker share its memory: what one
 * of them left there of a key they share would look like a leak of the keystore.
 */
export const KEY = "0x5a88b33df61f5717cb640e562fb4901ccce80c8eb74b33d850fa7389dfd115b1";
export const ADDRESS = "0x4cc769443d6648d43ff4282910fe74722b3aa7d3";

export const PASSWORD = "correct horse battery staple";

/** The key a file holds, in clear, for a password in clear. */
export const opened = (file: string, password: string = PASSWORD) =>
  Effect.map(Keystore.decrypt(file, Redacted.make(password)), Redacted.value);

/** What a file is refused for. */
export const refused = (file: string, password?: string) => Effect.flip(opened(file, password));

/** Bytes `crypto.subtle` was given or gave: what they were then, and the same bytes now. */
interface Seen {
  readonly by: string;
  readonly was: string;
  readonly now: Uint8Array;
}

/** The `crypto` of the platform, and all that went through its `subtle` in clear. */
export const watched = () => {
  const seen: Array<Seen> = [];
  const see = (by: string, bytes: Uint8Array) => {
    // the whole buffer: a part of it that is wiped says nothing of the rest
    seen.push({ by, was: hex(bytes), now: new Uint8Array(bytes.buffer) });
    return bytes;
  };
  const real = globalThis.crypto.subtle;
  const subtle: Partial<SubtleCrypto> = {
    importKey: (...args: ReadonlyArray<any>) => {
      see(`${args[2]} key`, args[1]);
      return (real.importKey as any)(...args);
    },
    deriveBits: async (...args) => {
      const bits = await real.deriveBits(...args);
      see("derived", new Uint8Array(bits));
      return bits;
    },
    encrypt: async (algorithm, key, data) => {
      see("given to AES", data as Uint8Array);
      const answer = await real.encrypt(algorithm, key, data);
      see("made by AES", new Uint8Array(answer));
      return answer;
    },
  };
  const crypto = {
    subtle,
    getRandomValues: (into: Uint8Array<ArrayBuffer>) => globalThis.crypto.getRandomValues(into),
    randomUUID: () => globalThis.crypto.randomUUID(),
  };
  return { seen, crypto: crypto as unknown as Crypto };
};

const hex = (bytes: Uint8Array) => Hex.fromBytes(bytes).slice(2);

/**
 * A keystore as another program writes it: made with the scrypt, the PBKDF2 and the AES of
 * Node.js, and none of the code that is tested. It costs next to nothing to open.
 */
export const written = ({
  key = KEY,
  password = PASSWORD,
  kdf = "scrypt",
  iv = randomBytes(16),
}: {
  readonly key?: string;
  readonly password?: string;
  readonly kdf?: "scrypt" | "pbkdf2";
  readonly iv?: Uint8Array;
} = {}) => {
  const salt = randomBytes(32);
  const derived =
    kdf === "scrypt"
      ? scryptSync(password, salt, 32, { N: 2, r: 8, p: 1 })
      : pbkdf2Sync(password, salt, 2, 32, "sha256");
  const cipher = createCipheriv("aes-128-ctr", derived.subarray(0, 16), iv);
  const ciphertext = cipher.update(Buffer.from(key.slice(2), "hex"));
  return {
    crypto: {
      cipher: "aes-128-ctr",
      cipherparams: { iv: hex(iv) },
      ciphertext: hex(ciphertext),
      kdf,
      kdfparams:
        kdf === "scrypt"
          ? { dklen: 32, n: 2, p: 1, r: 8, salt: hex(salt) }
          : { c: 2, dklen: 32, prf: "hmac-sha256", salt: hex(salt) },
      mac: Hash.keccak256(Buffer.concat([derived.subarray(16), ciphertext])).slice(2),
    },
    id: "3198bc9c-6672-4ab3-9995-4942343ae5b6",
    version: 3,
  };
};

/**
 * What `cast wallet` prints. Its home is the folder of the test too: whatever it is asked, the
 * keystores of the person who runs the tests are out of its reach.
 */
export const cast = (home: string, ...args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    return yield* spawner.string(
      ChildProcess.make("cast", ["wallet", ...args], { env: { HOME: home }, extendEnv: true }),
    );
  });
