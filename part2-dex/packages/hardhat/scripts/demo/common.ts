// Shared helpers for the Part 2 demo scripts (run them on the in-process network: --network hardhat).
import { network } from "hardhat";
import type { Balloons, DEX, DEXv2 } from "../../types/ethers-contracts/index.js";

export const { ethers } = await network.create();

export const E = (v: string | number) => ethers.parseEther(String(v));
export const fmt = (v: bigint, digits = 4) => Number(ethers.formatEther(v)).toFixed(digits);
export const pct = (num: number, digits = 2) => `${num >= 0 ? "" : "-"}${Math.abs(num).toFixed(digits)}%`;

export const POOL_ETH = E(10);
export const POOL_BAL = E(400); // 40 BAL per ETH

export async function latestTimestamp() {
  return (await ethers.provider.getBlock("latest"))!.timestamp;
}

export async function increaseTime(seconds: number) {
  await ethers.provider.send("evm_increaseTime", [seconds]);
  await ethers.provider.send("evm_mine", []);
}

export async function snapshot(): Promise<string> {
  return ethers.provider.send("evm_snapshot", []);
}

export async function revert(id: string) {
  await ethers.provider.send("evm_revert", [id]);
}

/** Deploy Balloons and both DEX versions, each seeded with POOL_ETH / POOL_BAL by the deployer.
 *  Pass { withV1: false } / { withV2: false } to leave a pool unseeded so the deployer keeps 600 of its 1000 BAL. */
export async function deployPools({ withV1 = true, withV2 = true } = {}) {
  const [deployer, ...others] = await ethers.getSigners();
  const balloons = (await (await ethers.getContractFactory("Balloons")).deploy()) as unknown as Balloons;
  const tokenAddr = await balloons.getAddress();
  const dexV1 = (await (await ethers.getContractFactory("DEX")).deploy(tokenAddr)) as unknown as DEX;
  const dexV2 = (await (await ethers.getContractFactory("DEXv2")).deploy(tokenAddr)) as unknown as DEXv2;
  if (withV2) {
    await (await balloons.approve(await dexV2.getAddress(), POOL_BAL)).wait();
    await (await dexV2.init(POOL_BAL, { value: POOL_ETH })).wait();
  }
  if (withV1) {
    await (await balloons.approve(await dexV1.getAddress(), POOL_BAL)).wait();
    await (await dexV1.init(POOL_BAL, { value: POOL_ETH })).wait();
  }
  return { deployer, others, balloons, dexV1, dexV2 };
}

export function table(headers: string[], rows: (string | number)[][]) {
  const cells = [headers, ...rows.map(r => r.map(String))];
  const widths = headers.map((_, i) => Math.max(...cells.map(r => r[i].length)));
  const line = (r: string[]) => "| " + r.map((c, i) => c.padStart(widths[i])).join(" | ") + " |";
  console.log(line(headers));
  console.log("|" + widths.map(w => "-".repeat(w + 2)).join("|") + "|");
  for (const r of cells.slice(1)) console.log(line(r));
}
