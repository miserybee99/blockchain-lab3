# Lab 03 — Part 2: DEX deep dive (Challenge 4 extension)

Group: 23127354 Vũ Tiến Dũng · 23127358 Trần Bình Duy · 23127388 Nguyễn Văn Khánh

The Part 1 `DEX.sol` (v1, SpeedRunEthereum Challenge 4) next to an extended **DEXv2** that fixes the risks the
report measures. Everything runs on the in-process Hardhat network.

## Contracts (`packages/hardhat/contracts`)

| File | Purpose |
|------|---------|
| `Balloons.sol` | ERC-20 BAL (challenge-provided) |
| `DEX.sol` | Part 1 DEX v1 (x·y=k, 0.3% fee) — unchanged, passes the 12 grading tests |
| `DEXv2.sol` | v1 curve + `minOut`/`deadline` slippage protection, ERC-20 LP token (`BAL-LP`, √(x·y) first mint, `MINIMUM_LIQUIDITY` locked), internal reserves, Uniswap-V2-style cumulative prices, `ReentrancyGuard` |
| `TwapOracle.sol` | fixed-window TWAP over DEXv2 (`update()` / `consult*()`) |
| `test/ReentrancyAttacker.sol` | tries to re-enter DEXv2 from the ETH callback (blocked) |
| `test/V1WithdrawReentrancy.sol` | exploits a cross-function reentrancy in v1 `withdraw()` → `ethToToken()` |

## Run

```bash
yarn install
yarn test                                    # 33 tests: 12 v1 grading + 21 DEXv2
yarn workspace @se-2/hardhat demo:price-impact
yarn workspace @se-2/hardhat demo:sandwich   # same-block front-run / victim / back-run, v1 vs v2
yarn workspace @se-2/hardhat demo:il         # impermanent loss measured vs 2√r/(1+r) − 1
yarn workspace @se-2/hardhat demo:twap       # spot vs 30-min TWAP under manipulation
yarn workspace @se-2/hardhat demo:reentrancy # v1 withdraw() reentrancy
yarn workspace @se-2/hardhat demo:gas        # gas overhead v1 → v2
```

Saved outputs are in `packages/hardhat/demo-output/`.

## Key results

| Experiment | v1 | v2 |
|-----------|----|----|
| Sandwich, victim swaps 1 ETH (pool 10 ETH / 400 BAL) | victim loses up to 67.8%, attacker +0.67 ETH | naive attack: victim tx reverts, attacker −0.014 ETH; best attack at 0.5% tolerance: +0.0053 ETH |
| 20 ETH one-block price push | spot −88.9% | 30-min TWAP −0.05% |
| `withdraw()` reentrancy (attacker = 50% LP, swaps 5 ETH) | other LP loses 16.6% | blocked (`ReentrancyGuardReentrantCall`) |
| Gas, ETH → BAL swap | 40,270 | 72,525 (+80%) |
