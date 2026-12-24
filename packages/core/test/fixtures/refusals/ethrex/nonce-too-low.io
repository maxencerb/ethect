// a transaction whose nonce the account already used, long ago: nonce 0 of an account anyone can sign for
// recorded from ethrex/v33.0.0-hegota-devnet-1-d308eb9f on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86d82053980843b9aca008506fc23ac008252089470997970c51812dc3a010c7d01b50e0d17dc79c88080c080a09e3a4ec0e53a11ea3967c461ceee0943e6fc814961dc15a87824de6cfaef2bcca036bcbfa2348bc390c06ddd6769d58946f2b49a6ba831cf20c3cf767adefe334b"]}
<< {"error":{"code":-32000,"message":"Nonce for account too low"},"id":1,"jsonrpc":"2.0"}
