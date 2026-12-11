// Demo 5 — gas cost of the extra safety in DEXv2 vs the Part 1 DEX (warm storage, steady state).
//   yarn demo:gas
import { ethers, E, table, deployPools, latestTimestamp } from "./common.js";

const { deployer, balloons, dexV1, dexV2 } = await deployPools();
await (await balloons.approve(await dexV1.getAddress(), ethers.MaxUint256)).wait();
await (await balloons.approve(await dexV2.getAddress(), ethers.MaxUint256)).wait();

async function gasOf(p: Promise<{ wait: () => Promise<unknown> }>) {
  const rc = (await (await p).wait()) as { gasUsed: bigint };
  return rc.gasUsed;
}
const dl = async () => (await latestTimestamp()) + 600;

// warm up every code path once so both versions are measured with non-zero storage slots
await gasOf(dexV1.ethToToken({ value: E("0.1") }));
await gasOf(dexV2.ethToToken(0, await dl(), { value: E("0.1") }));

const rows: (string | number)[][] = [];
const add = (name: string, a: bigint, b: bigint) =>
  rows.push([name, a.toString(), b.toString(), `+${(((Number(b) - Number(a)) / Number(a)) * 100).toFixed(1)}%`]);

add(
  "ETH → BAL swap",
  await gasOf(dexV1.ethToToken({ value: E("0.5") })),
  await gasOf(dexV2.ethToToken(0, await dl(), { value: E("0.5") })),
);
add("BAL → ETH swap", await gasOf(dexV1.tokenToEth(E("5"))), await gasOf(dexV2.tokenToEth(E("5"), 0, await dl())));
add(
  "add liquidity",
  await gasOf(dexV1.deposit({ value: E("0.5") })),
  await gasOf(dexV2.addLiquidity(E("100"), 0, await dl(), { value: E("0.5") })),
);
add(
  "remove liquidity",
  await gasOf(dexV1.withdraw(E("0.5"))),
  await gasOf(dexV2.removeLiquidity((await dexV2.balanceOf(deployer.address)) / 20n, 0, 0, await dl())),
);
table(["operation", "v1 gas", "v2 gas", "overhead"], rows);
