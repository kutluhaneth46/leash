# Notices

Leash was written from scratch for the QDay Aevum Builder Challenge 1, starting on 1 December 2026.

## Starter kit

The network details (chain id 44005, RPC, explorer, the tUSD8 address and its EIP-712 domain), the
Shanghai EVM setting, and the idea of scanning bytecode for Cancun only opcodes come from the
[QDay Aevum Starter Kit](https://github.com/qday-io/aevum-starter-kit), MIT licensed, Copyright (c) 2026 PQA Labs.
No contract, test or app code from the kit is copied here. `tools/check-shanghai.mjs` is my own rewrite of the
kit's opcode check.

## Libraries

| Project | Version | License | How it is used |
|---|---|---|---|
| [OpenZeppelin Contracts](https://github.com/OpenZeppelin/openzeppelin-contracts) | v5.1.0 | MIT | git submodule: SafeERC20, EIP712, ECDSA, ReentrancyGuard, ERC20 for the test token |
| [forge-std](https://github.com/foundry-rs/forge-std) | v1.9.6 | MIT or Apache 2.0 | git submodule, tests and scripts only |
| [viem](https://github.com/wevm/viem) | 2.58.8 | MIT | npm, the agent's chain client |
| [@noble/post-quantum](https://github.com/paulmillr/noble-post-quantum) | 0.7.1 | MIT | npm, ML-DSA-65 keys, signing and verification in the agent and the dashboard |
| [Next.js](https://github.com/vercel/next.js) | 16.4.6 | MIT | npm, the dashboard |
| [React](https://github.com/facebook/react) | 19.3.1 | MIT | npm, the dashboard |
