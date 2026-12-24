// a transaction with blobs, past the next nonce of the account. Its 280 kB of hex are cut short here
// recorded from Geth/v1.17.10-stable-1df30b18/linux-arm64/go1.27.3 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x03fa02194bf88b820539…"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"nonce too high: tx nonce 7, gapped nonce 5"}}
