// a transaction with blobs, past the next nonce of the account. Its 280 kB of hex are cut short here
// not recorded: written from the source of Nethermind 2.2.2: AcceptTxResult.NonceGap, whose text is TxPoolErrorMessages.NonceTooHigh in src/Nethermind/Nethermind.TxPool. Nethermind 1.36.0 has the same text
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x03fa02194bf88b820539…"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"nonce too high"}}
