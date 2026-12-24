// a transaction with blobs, past the next nonce of the account. Its 280 kB of hex are cut short here
// not recorded: written from the source of Erigon v3.8.2: BlobNonceGap, in rpc/jsonrpc/send_transaction.go, which writes the name of the import result before the reason of txnprovider/txpool/txpoolcfg/txpoolcfg.go
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x03fa02194bf88b820539…"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"INTERNAL_ERROR: nonce-gapped blob transaction"}}
