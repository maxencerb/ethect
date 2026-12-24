// a transfer with 20,000 gas, less than the 21,000 of any transaction
// recorded from besu/v26.11.3/linux-aarch_64/openjdk-java-25 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86d8205398084773594008504a817c800824e209470997970c51812dc3a010c7d01b50e0d17dc79c88080c001a025d577449dc1c7d02d1eda867251027e7c535a6b4247d7b33d8264b41779eaafa027798a5588605792ab7991839481d86589b1450eb9b917bfe430b26c9ffe8c64"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32003,"message":"Intrinsic gas exceeds gas limit"}}
