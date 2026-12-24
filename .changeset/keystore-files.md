---
"@ethect/core": minor
---

`Keystore`: a private key in a file that a password opens, as geth, Foundry and ethers write it. A script takes the key its author already keeps, and none is in clear in an environment variable.

```ts
const file = yield* fs.readFileString(`${home}/.foundry/keystores/deployer`);
const password = yield* Prompt.run(Prompt.Password({ message: "Password of deployer" }));

const key = yield* Keystore.decrypt(file, password); // Redacted, as every key is
const Deployer = Signer.privateKey(key);
```

- `Keystore.decrypt(file, password)` takes the text of a file of version 3, with scrypt or PBKDF2. It fails with `Keystore.Error`, whose `reason` tells a wrong password, a text that is no keystore, a cipher that is not known, and an address that is not the one of the key.
- `Keystore.encrypt(key, password)` gives the text of a new file, at the cost geth uses.
- What a file may ask for has a limit: 4,194,304 rounds, and 1,024 for `r × p` of scrypt. It is twice the work of a file of geth, a few seconds and 512 MiB. A file that asks for more is refused before any work.
- The password and the key are `Redacted`. Neither they nor what the file holds is in a failure, a log or a span.

No new dependency, and no byte more for a program that does not use it. No breaking change.
