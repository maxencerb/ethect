// a transaction that carries an authorization of an account with transactions on their way
// not recorded: written from the source of Besu 26.11.3: DELEGATION_AUTHORITY_HAS_PENDING_TRANSACTIONS in ethereum/api/src/main/java/org/hyperledger/besu/ethereum/api/jsonrpc/internal/response/RpcErrorType.java
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f868827a69800184773594018252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c001a076381209471c20a304c1cfd258119d5d725f8cf11ff5db32305da7efebede177a05c21960c1525a6bba00e722463ea40c3b806f13bdb75e90d7199f9e35e80cd53"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"Code delegation authority has pending transactions beyond its next nonce"}}
