// a transfer with 20,000 gas, less than the 21,000 of any transaction
// recorded from erigon/3.8.2-8a3f3b2c/linux-arm64/go1.27.4 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86d8205398084773594008504a817c800824e209470997970c51812dc3a010c7d01b50e0d17dc79c88080c001a02f60fcaf0287f19808a895569c0d98ca8905ed4e442a75e0dfb64d9bcc47dd4aa05a1dc62a48e64c7468dd19b4ffa02705b750e8f0608e52842a20155db8fa4a7a"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"INTERNAL_ERROR: IntrinsicGas"}}
