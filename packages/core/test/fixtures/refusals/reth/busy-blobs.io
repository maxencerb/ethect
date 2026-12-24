// a transaction without blobs, of an account that has one with blobs on its way
// not recorded: written from the source of reth v2.11.0: PoolErrorKind::ExistingConflictingTransactionType in crates/transaction-pool/src/error.rs
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f868827a69800184773594018252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c001a076381209471c20a304c1cfd258119d5d725f8cf11ff5db32305da7efebede177a05c21960c1525a6bba00e722463ea40c3b806f13bdb75e90d7199f9e35e80cd53"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32603,"message":"transaction type 2 conflicts with existing transaction for 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"}}
