// a transaction that carries an authorization of an account with transactions on their way
// not recorded: written from the source of Erigon v3.8.2: ErrAuthorityReserved, in rpc/jsonrpc/send_transaction.go, which writes the name of the import result before the reason of txnprovider/txpool/txpoolcfg/txpoolcfg.go
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f868827a69800184773594018252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c001a076381209471c20a304c1cfd258119d5d725f8cf11ff5db32305da7efebede177a05c21960c1525a6bba00e722463ea40c3b806f13bdb75e90d7199f9e35e80cd53"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"INTERNAL_ERROR: EIP-7702 transaction with authority already reserved"}}
