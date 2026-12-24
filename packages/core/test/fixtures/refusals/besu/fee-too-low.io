// a transaction whose cap is below the base fee
// recorded from besu/v26.11.3/linux-aarch_64/openjdk-java-25 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f8648205398001018252089470997970c51812dc3a010c7d01b50e0d17dc79c88080c080a0eb6c48ab858260231407d5332579c1216e8e2d9a4490aba75da13f0b155166fba06bde73967243f9c94da8fa11ad7b391fa0949b9b9590ae952f3301a703c43dc7"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32009,"message":"Gas price below configured minimum gas price"}}
