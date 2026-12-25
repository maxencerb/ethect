// a node that keeps no trie says null for the proof of an account
// recorded from Geth/v1.8.3/linux-amd64/go1.26.12 on 2026-12-25
>> {"jsonrpc":"2.0","id":1,"method":"eth_getProof","params":["0xca11bde05977b3631167028862be2a173976ca11",["0x0000000000000000000000000000000000000000000000000000000000000000"],"latest"]}
<< {"jsonrpc":"2.0","id":1,"result":{"address":"0xca11bde05977b3631167028862be2a173976ca11","accountProof":null,"balance":"0x0","codeHash":"0xd5c15df687b16f2ff992fc8d767b4216323184a2bbc6ee2f9c398c318e770891","nonce":"0x1","storageHash":"0x56e81f171bcc55a6ff8345e692c0f86e5b48e01b996cadc001622fb5e363b421","storageProof":[{"key":"0x0000000000000000000000000000000000000000000000000000000000000000","value":"0x0","proof":[]}]}}
