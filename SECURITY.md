# Security

## Report a vulnerability

Write to us in private, with [a report on GitHub](https://github.com/maxencerb/ethect/security/advisories/new).
If you cannot, write to dev@maxencerb.com. Please open no public issue or pull request for it.

Say which package and version it is, what an attacker controls, and what they get. A test that shows it
helps most. Use a local chain and keys made for the test.

Once a repair is published, the advisory says what was wrong, and names you if you like.

## Versions

The last version of each package gets the repairs: `@ethect/core`, `@ethect/walletconnect` and
`@ethect/ui`. They are in alpha, and older versions get none.

## What counts

- A key, a phrase, a password or the URL of a node that gets into an error, a log or a trace.
- Something signed or sent that is not what the program asked for.
- An answer of a node, a contract, a wallet or a relay that is believed when it should be refused, or
  that stops a server or a page.
- Code that runs in a page because of a name, an icon or a link that somebody else chose.
- `ethect.dev` and `connect.ethect.dev`.

The apps in `examples/` show how to use the library. A mistake in them counts too, since people copy
them.

## Check what you install

GitHub Actions publishes the versions from this repository, with a
[provenance](https://docs.npmjs.com/generating-provenance-statements) that names the commit. npm checks
it for what is in your project:

```bash
npm audit signatures
```
