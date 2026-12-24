// a transaction with blobs, at the nonce of a pending one without. Its 280 kB of hex are cut short here
// not recorded: written from the source of ethrex v35.0.0: MempoolError::ReplacementTypeMismatch in crates/blockchain/error.rs
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x03fa02194bf88b820539…"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"Attempted to replace a pooled transaction with one of a different category (blob vs. non-blob)"}}
