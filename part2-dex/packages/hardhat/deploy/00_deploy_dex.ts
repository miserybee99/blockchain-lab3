import { parseEther } from "viem";
import { artifacts, deployScript } from "../rocketh/deploy.js";

/**
 * Deploys "Balloons" and "DEX".
 *
 * On localhost, the deployer account is the one that comes with Hardhat, which is already funded.
 *
 * When deploying to live networks (e.g `yarn deploy --network sepolia`), the deployer account
 * should have sufficient balance to pay for the gas fees for contract creation.
 *
 * You can generate a random account with `yarn generate` which will fill DEPLOYER_PRIVATE_KEY_ENCRYPTED
 * in the .env file (used in hardhat.config.ts).
 * Run `yarn account` to check the deployer balance on every network.
 */
export default deployScript(
  async ({ deploy, execute, namedAccounts, name }) => {
    const { deployer } = namedAccounts;
    // Live testnets: seed a small pool so we don't need 5 test ETH (price: 1 ETH = 100 BAL)
    const isLocal = name === "default" || name === "localhost";
    const initEth = isLocal ? parseEther("5") : parseEther("0.05");
    const initTokens = parseEther("5");

    const balloons = await deploy("Balloons", {
      account: deployer,
      artifact: artifacts.Balloons,
      args: [],
    });

    const dex = await deploy("DEX", {
      account: deployer,
      artifact: artifacts.DEX,
      args: [balloons.address],
    });

    // CHECKPOINT 2: Send 10 balloons to the frontend address on deploy.
    // Leave empty to keep everything on the deployer.
    const frontendAddress = "0xfc909A6122E4B018F78B1FA43524FB6210d61786";
    if (frontendAddress) {
      await execute(balloons, {
        functionName: "transfer",
        args: [frontendAddress as `0x${string}`, parseEther("10")],
        account: deployer,
      });
    }

    // CHECKPOINT 3: init DEX on deploy (5 ETH + 5 BAL locally, 0.05 ETH + 5 BAL on testnets)
    console.log("Approving DEX (" + dex.address + ") to take Balloons from main account...");
    await execute(balloons, { functionName: "approve", args: [dex.address, parseEther("100")], account: deployer });
    console.log("INIT exchange...");
    await execute(dex, { functionName: "init", args: [initTokens], value: initEth, account: deployer });
  },
  // Tags are useful if you have multiple deploy files and only want to run one of them.
  // e.g. yarn deploy --tags DEX
  { tags: ["Balloons", "DEX"] },
);
