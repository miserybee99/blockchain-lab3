// Demo 2 — sandwich attack (MEV) against the Part 1 DEX (v1) vs DEXv2 with slippage protection.
//
// Each scenario is mined as ONE block: automine is switched off, the attacker's front-run (tip 3 gwei),
// the victim's swap (tip 2 gwei) and the attacker's back-run (tip 1 gwei) wait in the mempool, and the
// node orders them by priority fee — exactly what a searcher bidding for position does on mainnet.
//   yarn demo:sandwich
import {
  ethers,
  E,
  fmt,
  pct,
  table,
  POOL_ETH,
  POOL_BAL,
  deployPools,
  snapshot,
  revert,
  latestTimestamp,
} from "./common.js";

const { balloons, dexV1, dexV2, others } = await deployPools();
const [victim, attacker] = others;
const v1Addr = await dexV1.getAddress();
const v2Addr = await dexV2.getAddress();
await (await balloons.connect(attacker).approve(v1Addr, ethers.MaxUint256)).wait();
await (await balloons.connect(attacker).approve(v2Addr, ethers.MaxUint256)).wait();

const VICTIM_ETH = E(1);
const gwei = (n: number) => ethers.parseUnits(String(n), "gwei");
const txOpts = (tip: number, value?: bigint) => ({
  maxPriorityFeePerGas: gwei(tip),
  maxFeePerGas: gwei(100),
  gasLimit: 300_000n,
  ...(value !== undefined ? { value } : {}),
});

// same integer math as DEX.price()
const price = (x: bigint, xr: bigint, yr: bigint) => (x * 997n * yr) / (xr * 1000n + x * 997n);
const fairOut = price(VICTIM_ETH, POOL_ETH, POOL_BAL);

type Result = { victimGot: bigint; victimReverted: boolean; attackerProfit: bigint; order: string };

async function runBlock(version: "v1" | "v2", frontEth: bigint, minOut: bigint): Promise<Result> {
  const snap = await snapshot();
  const deadline = (await latestTimestamp()) + 600;
  const frontOut = frontEth > 0n ? price(frontEth, POOL_ETH, POOL_BAL) : 0n;
  const victimBalBefore = await balloons.balanceOf(victim.address);
  const attackerEthBefore = await ethers.provider.getBalance(attacker.address);

  await ethers.provider.send("evm_setAutomine", [false]);
  const hashes: { tag: string; hash: string }[] = [];
  if (frontEth > 0n) {
    const tx =
      version === "v1"
        ? await dexV1.connect(attacker).ethToToken(txOpts(3, frontEth))
        : await dexV2.connect(attacker).ethToToken(0, deadline, txOpts(3, frontEth));
    hashes.push({ tag: "front", hash: tx.hash });
  }
  const vtx =
    version === "v1"
      ? await dexV1.connect(victim).ethToToken(txOpts(2, VICTIM_ETH))
      : await dexV2.connect(victim).ethToToken(minOut, deadline, txOpts(2, VICTIM_ETH));
  hashes.push({ tag: "victim", hash: vtx.hash });
  if (frontEth > 0n) {
    const tx =
      version === "v1"
        ? await dexV1.connect(attacker).tokenToEth(frontOut, txOpts(1))
        : await dexV2.connect(attacker).tokenToEth(frontOut, 0, deadline, txOpts(1));
    hashes.push({ tag: "back", hash: tx.hash });
  }
  await ethers.provider.send("evm_mine", []);
  await ethers.provider.send("evm_setAutomine", [true]);

  let attackerGas = 0n;
  let victimReverted = false;
  const placed: { tag: string; index: number }[] = [];
  for (const { tag, hash } of hashes) {
    const rc = (await ethers.provider.getTransactionReceipt(hash))!;
    placed.push({ tag, index: rc.index });
    if (tag === "victim") victimReverted = rc.status === 0;
    else attackerGas += rc.gasUsed * rc.gasPrice;
  }
  const order = placed
    .sort((a, b) => a.index - b.index)
    .map(p => p.tag)
    .join(" → ");
  const victimGot = (await balloons.balanceOf(victim.address)) - victimBalBefore;
  const attackerProfit = (await ethers.provider.getBalance(attacker.address)) - attackerEthBefore + attackerGas;
  await revert(snap);
  return { victimGot, victimReverted, attackerProfit, order };
}

console.log(`\nPool ${fmt(POOL_ETH, 0)} ETH / ${fmt(POOL_BAL, 0)} BAL, victim swaps ${fmt(VICTIM_ETH, 0)} ETH → BAL.`);
console.log(`Fair output (no attack): ${fmt(fairOut)} BAL. Attacker profit excludes gas.\n`);

// --- Part A: v1 has no minimum output, so any front-run size works -------------------------------
console.log("A) Part 1 DEX (v1) — no slippage protection");
const rowsA: (string | number)[][] = [];
for (const front of ["0", "1", "2", "3", "5", "8"]) {
  const r = await runBlock("v1", E(front), 0n);
  const loss = Number(fairOut - r.victimGot) / Number(fairOut);
  rowsA.push([front, r.order, fmt(r.victimGot), pct(loss * 100), fmt(r.attackerProfit, 5)]);
}
table(["front-run ETH", "block order", "victim BAL", "victim loss", "attacker profit ETH"], rowsA);

// --- Part B: v2 with a slippage tolerance -------------------------------------------------------
// The best an attacker can do is the largest front-run that still leaves the victim >= minOut.
function maxFrontFor(minOut: bigint) {
  let lo = 0n;
  let hi = E(100);
  while (hi - lo > E("0.0001")) {
    const mid = (lo + hi) / 2n;
    const out = price(mid, POOL_ETH, POOL_BAL);
    const victimOut = price(VICTIM_ETH, POOL_ETH + mid, POOL_BAL - out);
    if (victimOut >= minOut) lo = mid;
    else hi = mid;
  }
  return lo;
}

console.log("\nB) DEXv2 — victim sets minTokensOut = fair quote × (1 − tolerance)");
const rowsB: (string | number)[][] = [];
for (const tolBps of [50n, 100n, 300n, 500n, 1000n]) {
  const minOut = (fairOut * (10_000n - tolBps)) / 10_000n;
  // naive attacker reusing the v1 strategy (3 ETH front-run)
  const naive = await runBlock("v2", E(3), minOut);
  // optimal attacker: biggest front-run the tolerance allows
  const front = maxFrontFor(minOut);
  const best = await runBlock("v2", front, minOut);
  rowsB.push([
    pct(Number(tolBps) / 100, 1),
    naive.victimReverted ? "REVERT" : fmt(naive.victimGot),
    fmt(naive.attackerProfit, 5),
    fmt(front, 3),
    best.victimReverted ? "REVERT" : fmt(best.victimGot),
    fmt(best.attackerProfit, 5),
  ]);
}
table(
  ["tolerance", "victim (3 ETH front)", "attacker profit", "max front ETH", "victim (max front)", "attacker profit"],
  rowsB,
);
console.log("\nA reverted swap costs the victim only gas; the attacker still pays 2 × 0.3% fee on the round trip.");
