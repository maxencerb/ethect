// a transfer with 20,000 gas, less than the 21,000 of any transaction
// recorded from anvil/v1.9.0 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86d827a698084773594008504a817c800824e209470997970c51812dc3a010c7d01b50e0d17dc79c88080c080a08600f06d53d2c11617136c6f6f56357f3377e28c9a7b441950216ce13fc6a343a043beaae7505d04c6bc3ba47265bf7549c7c92598618fbac117f193ba615691c2"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"intrinsic gas too low"}}
