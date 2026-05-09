const { ethers } = require('ethers');
const config = require('./config');

const CHAINLINK_BTC_USD = '0xc907E116054Ad103354f2D350FD2455D0EB91572';
const CHAINLINK_ABI = [
  'function latestRoundData() external view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)'
];

let provider = null;
let btcContract = null;

function initChainlink() {
  if (provider) return;
  let rpcUrl = config.POLYGON_RPC_URL;
  if (rpcUrl.startsWith('ws')) {
    rpcUrl = rpcUrl.replace(/^ws(s)?:\/\//, 'http$1://');
  }
  
  if (global.providerInstance) {
    provider = global.providerInstance;
  } else {
    provider = new ethers.providers.JsonRpcProvider(rpcUrl);
  }

  btcContract = new ethers.Contract(CHAINLINK_BTC_USD, CHAINLINK_ABI, provider);
}

async function getLiveBtcPrice() {
  initChainlink();
  try {
    const data = await btcContract.latestRoundData();
    // Chainlink BTC/USD has 8 decimals
    const price = Number(ethers.utils.formatUnits(data.answer, 8));
    return price;
  } catch (error) {
    console.error('[Chainlink] Error fetching BTC price:', error.message);
    return null;
  }
}

module.exports = {
  getLiveBtcPrice
};
