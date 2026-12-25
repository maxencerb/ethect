// a transaction past the next nonce of the account, while the pool is nearly full
// not recorded: written from the source of ethrex v35.0.0: MempoolError::GapAdmissionDeniedUnderPressure in crates/blockchain/error.rs
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86d82053964843b9aca008506fc23ac008252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c080a0ae97a32cfe53e3dabefb9bfdb03960099c54796916956737a9c390f8e4742066a04d9d17fa1e74b4eb121c3e6fe7d78c665ecd079efde01a07844ad546fe39e881"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"Mempool 91% full; rejecting gapped-nonce tx (nonce gap = 100)"}}
