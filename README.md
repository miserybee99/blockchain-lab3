# Blockchain Lab 03 — SpeedRunEthereum Challenges 0–5

Individual part of Lab 03: complete challenges 0–5 on [speedrunethereum.com](https://speedrunethereum.com/).
Each folder is a standalone [Scaffold-ETH 2](https://scaffoldeth.io) project (Hardhat flavor) created with
`npx create-eth@2.1.0 -e challenge-<name> -s hardhat`.

| # | Challenge | Folder | Main contract(s) | Local tests |
|---|-----------|--------|------------------|-------------|
| 0 | Tokenization (NFT) | [`challenge-tokenization`](./challenge-tokenization) | `YourCollectible.sol` | 3/3 ✅ |
| 1 | Crowdfunding | [`challenge-crowdfunding`](./challenge-crowdfunding) | `CrowdFund.sol` | 13/13 ✅ |
| 2 | Token Vendor | [`challenge-token-vendor`](./challenge-token-vendor) | `YourToken.sol`, `Vendor.sol` | 13/13 ✅ |
| 3 | Dice Game | [`challenge-dice-game`](./challenge-dice-game) | `RiggedRoll.sol` | 8/8 ✅ |
| 4 | Build a DEX | [`challenge-dex`](./challenge-dex) | `DEX.sol` | 12/12 ✅ |
| 5 | Oracles | [`challenge-oracles`](./challenge-oracles) | `WhitelistOracle.sol`, `StakingOracle.sol`, `OptimisticOracle.sol` | 81/81 ✅ |

## Deployments (Sepolia)

All contracts are verified on Etherscan.

| # | Challenge | Live app (Vercel) | Contract (Etherscan) |
|---|-----------|-------------------|----------------------|
| 0 | Tokenization | [lab3-tokenization.vercel.app](https://lab3-tokenization.vercel.app) | [`YourCollectible`](https://sepolia.etherscan.io/address/0x5f88ca4ea6fcf5e7d72e0dccfe3bcac1d9a46aa3) |
| 1 | Crowdfunding | [lab3-crowdfunding.vercel.app](https://lab3-crowdfunding.vercel.app) | [`CrowdFund`](https://sepolia.etherscan.io/address/0xdc3335469cd957be2d33b30a8612eb04dbe50088) |
| 2 | Token Vendor | [lab3-token-vendor.vercel.app](https://lab3-token-vendor.vercel.app) | [`Vendor`](https://sepolia.etherscan.io/address/0xe641084aefa7b825419d80ebc2b8243a8fe1a549) |
| 3 | Dice Game | [lab3-dice-game.vercel.app](https://lab3-dice-game.vercel.app) | [`RiggedRoll`](https://sepolia.etherscan.io/address/0x531d097c2de5ddf9dba1ab3a3b9de60a77e3bc03) |
| 4 | DEX | [lab3-dex.vercel.app](https://lab3-dex.vercel.app) | [`DEX`](https://sepolia.etherscan.io/address/0x858dbf2dffd5580197a56b444eab4c75339a2d72) |
| 5 | Oracles | [lab3-oracles.vercel.app](https://lab3-oracles.vercel.app) | [`WhitelistOracle`](https://sepolia.etherscan.io/address/0xee9d215049a11194aa9ab6351fdddbe7346ae942), [`StakingOracle`](https://sepolia.etherscan.io/address/0x959907c40208c21ffac5620d6aaf17b90c4ba6ab), [`OptimisticOracle`](https://sepolia.etherscan.io/address/0x7805f529793c2f2a991fa200c36b775f48542b2c) |

## What was implemented

- **0 – Tokenization**: ERC-721 collectible (`ERC721Enumerable` + `ERC721URIStorage`), mint / transfer via UI.
- **1 – Crowdfunding**: `contribute()` with balance tracking + `Contribution` event, `withdraw()` using
  checks-effects-interactions, `execute()` state machine (deadline + 1 ETH threshold → `FundingRecipient.complete()`
  or open withdrawals), `timeLeft()`, `receive()`, and the `notCompleted` side-quest modifier.
- **2 – Token Vendor**: GLD ERC-20 (1000 minted), `buyTokens()` at 100 GLD/ETH, owner-only `withdraw()`,
  `sellTokens()` using the `approve` → `transferFrom` pattern; buy/sell UI and event pages enabled.
- **3 – Dice Game**: `RiggedRoll` recomputes `keccak256(blockhash(n-1), diceGame, nonce) % 16` in the same
  transaction and only calls `rollTheDice()` when the roll is a winner (0–5); owner-only `withdraw()`.
- **4 – DEX**: constant-product AMM (`x * y = k`, 0.3% fee), `init`, `ethToToken`, `tokenToEth`,
  `deposit` / `withdraw` liquidity with LP shares.
- **5 – Oracles**: whitelist oracle (median of fresh `SimpleOracle` prices), staking oracle (ORA stake,
  bucketed reports, rewards, inactivity penalty, slashing of >10% outliers, exit after waiting period),
  optimistic oracle (assert → propose → dispute → decider settlement, rewards / refunds, state machine).

## Part 2 (group) — Challenge 4 deep dive

[`part2-dex/`](part2-dex/) extends the Part 1 DEX into **DEXv2** (slippage + deadline protection, ERC-20 LP token
with `MINIMUM_LIQUIDITY`, internal reserves, TWAP oracle, `ReentrancyGuard`) and measures each attack on v1 vs v2
(sandwich, oracle manipulation, a cross-function reentrancy found in v1 `withdraw()`, impermanent loss, gas).
33 tests pass; see [`part2-dex/README.md`](part2-dex/README.md). The group report source is in
[`report-part2/main.tex`](report-part2/main.tex).

## Run a challenge locally

```bash
cd challenge-<name>
yarn install
yarn chain     # terminal 1
yarn deploy    # terminal 2
yarn start     # terminal 3 → http://localhost:3000
yarn test      # run the checkpoint tests
```
