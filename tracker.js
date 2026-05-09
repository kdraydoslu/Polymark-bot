const { ethers } = require('ethers');
const axios = require('axios');
const config = require('./config');

const CTF_CONTRACT_ADDRESS = '0x4d97dcd97ec945f40cf65f87097cae4c15228eee';
const CTF_ABI = [
  'event TransferSingle(address indexed operator, address indexed from, address indexed to, uint256 id, uint256 value)',
  'event TransferBatch(address indexed operator, address indexed from, address indexed to, uint256[] ids, uint256[] values)',
];

let provider;
let ctfContract;
let activeAddresses = [];
let signalCallback;
let lastProcessedBlock = 0;
let pollingInterval;
let tradePollingInterval;
let recentTradeKeys = new Set();
let lastTradePollAt = null;

function markTradeSeen(key) {
  recentTradeKeys.add(key);
  if (recentTradeKeys.size > 1000) {
    recentTradeKeys = new Set(Array.from(recentTradeKeys).slice(-500));
  }
}

async function pollRecentTradesFeed() {
  if (!activeAddresses.length || !signalCallback) {
    return;
  }

  try {
    const response = await axios.get(`https://data-api.polymarket.com/trades?limit=200&_cb=${Date.now()}`);
    const trades = response.data;
    
    if (!Array.isArray(trades)) {
      return;
    }

    let matched = 0;

    for (const trade of trades) {
      const proxy = String(trade.proxyWallet || '').toLowerCase();
      const maker = String(trade.maker || '').toLowerCase();
      const taker = String(trade.taker || '').toLowerCase();
      
      let wallet = null;
      if (proxy && activeAddresses.includes(proxy)) wallet = proxy;
      else if (maker && activeAddresses.includes(maker)) wallet = maker;
      else if (taker && activeAddresses.includes(taker)) wallet = taker;

      if (!wallet) {
        continue;
      }

      const tokenId = String(trade.asset || trade.tokenId || '');
      const side = String(trade.side || '').toUpperCase() === 'SELL' ? 'sell' : 'buy';
      const txHash = trade.transactionHash || `${wallet}-${tokenId}-${trade.timestamp}`;
      const uniqueKey = `${txHash}-${tokenId}-${side}`;

      if (recentTradeKeys.has(uniqueKey)) {
        continue;
      }

      markTradeSeen(uniqueKey);
      matched += 1;

      signalCallback({
        type: side,
        address: wallet,
        tokenId,
        amount: String(trade.size || trade.amount || '0'),
        txHash,
        marketTitle: trade.title || trade.marketTitle || '',
        outcome: trade.outcome || '',
        price: trade.price || null,
        source: 'tracked-wallet-feed',
      });
    }

    lastTradePollAt = new Date().toISOString();
    if (matched > 0) {
      console.log(`[Tracker Feed] Matched ${matched} tracked wallet trade(s).`);
    }
  } catch (error) {
    console.error('[Tracker Feed] Error:', error.message);
  }
}

async function pollUserSpecificActivity() {
  if (!activeAddresses.length || !signalCallback) {
    return;
  }

  for (const address of activeAddresses) {
    try {
      const response = await axios.get(`https://data-api.polymarket.com/activity?user=${address}&limit=20&_cb=${Date.now()}`);
      const activities = response.data;
      
      if (!Array.isArray(activities)) {
        continue;
      }

      let matched = 0;
      for (const item of activities) {
        // Handle both lowercase 'type' and uppercase 'side' fields found in different Polymarket API versions
        const rawSide = item.side || item.type || '';
        if (rawSide.toUpperCase() !== 'BUY' && rawSide.toUpperCase() !== 'SELL') {
          continue;
        }

        const side = rawSide.toLowerCase();
        const tokenId = String(item.asset || item.tokenId || '');
        if (!tokenId) continue;

        const txHash = item.transactionHash || `${address}-${tokenId}-${item.timestamp}`;
        const uniqueKey = `${txHash}-${tokenId}-${side}-userapi`;

        if (recentTradeKeys.has(uniqueKey)) {
          continue;
        }

        markTradeSeen(uniqueKey);
        matched += 1;

        signalCallback({
          type: side,
          address: address,
          tokenId,
          amount: String(item.size || item.amount || '0'),
          txHash,
          marketTitle: item.title || item.marketTitle || '',
          outcome: item.outcome || '',
          price: item.price || null,
          source: 'user-activity-api',
        });
      }

      if (matched > 0) {
        console.log(`[Tracker UserAPI] Found ${matched} new trade(s) for ${address}`);
      }
    } catch (error) {
      // Silent fail for individual user API errors to keep terminal clean
    }
  }
}

async function startTracker(addresses, onSignal) {
  activeAddresses = addresses.map((address) => address.toLowerCase());
  signalCallback = onSignal;

  if (!config.POLYGON_RPC_URL || config.POLYGON_RPC_URL.includes('ur_alchemy_key')) {
    console.warn('POLYGON_RPC_URL is not configured properly. Tracker will run with API polling only.');
  }

  try {
    if (config.POLYGON_RPC_URL && !config.POLYGON_RPC_URL.includes('ur_alchemy_key')) {
      if (config.POLYGON_RPC_URL.startsWith('ws')) {
        provider = new ethers.providers.WebSocketProvider(config.POLYGON_RPC_URL, 137);
      } else {
        provider = new ethers.providers.JsonRpcProvider(config.POLYGON_RPC_URL, 137);
      }

      ctfContract = new ethers.Contract(CTF_CONTRACT_ADDRESS, CTF_ABI, provider);
      console.log(`Starting tracker for ${activeAddresses.length} addresses.`);

      ctfContract.on('TransferSingle', (operator, from, to, id, value, event) => {
        const fromLower = from.toLowerCase();
        const toLower = to.toLowerCase();

        if (activeAddresses.includes(toLower)) {
          signalCallback({
            type: 'buy',
            address: toLower,
            tokenId: id.toString(),
            amount: value.toString(),
            txHash: event.transactionHash,
            source: 'ctf-transfer',
          });
        } else if (activeAddresses.includes(fromLower)) {
          signalCallback({
            type: 'sell',
            address: fromLower,
            tokenId: id.toString(),
            amount: value.toString(),
            txHash: event.transactionHash,
            source: 'ctf-transfer',
          });
        }
      });

      provider.on('error', (error) => {
        if (error.message?.includes('timed out') || error.code === 'SERVER_ERROR') {
          console.warn('[Tracker] RPC slow or timed out, polling fallback continues.');
        } else {
          console.error('[Tracker] Provider Error:', error);
        }
      });

      lastProcessedBlock = await provider.getBlockNumber().catch(() => 0);
      pollingInterval = setInterval(async () => {
        try {
          let currentBlock = await provider.getBlockNumber();
          currentBlock -= 3;
          if (currentBlock <= lastProcessedBlock) {
            return;
          }

          let fromBlock = lastProcessedBlock + 1;
          if (currentBlock - fromBlock > 100) {
            fromBlock = currentBlock - 100;
          }

          const filter = {
            address: CTF_CONTRACT_ADDRESS,
            fromBlock,
            toBlock: currentBlock,
            topics: [
              ethers.utils.id('TransferSingle(address,address,address,uint256,uint256)'),
            ],
          };

          const logs = await provider.getLogs(filter);
          for (const log of logs) {
            const parsed = ctfContract.interface.parseLog(log);
            const { from, to, id, value } = parsed.args;
            const fromLower = from.toLowerCase();
            const toLower = to.toLowerCase();

            if (activeAddresses.includes(toLower)) {
              signalCallback({
                type: 'buy',
                address: toLower,
                tokenId: id.toString(),
                amount: value.toString(),
                txHash: log.transactionHash,
                source: 'ctf-poll',
              });
            } else if (activeAddresses.includes(fromLower)) {
              signalCallback({
                type: 'sell',
                address: fromLower,
                tokenId: id.toString(),
                amount: value.toString(),
                txHash: log.transactionHash,
                source: 'ctf-poll',
              });
            }
          }

          lastProcessedBlock = currentBlock;
        } catch (error) {
          // Silent fail for RPC polling to keep logs focused on trades
        }
      }, 5000);
    }
  } catch (error) {
    console.error('Error starting chain tracker:', error.message);
  }

  // Method 1: Global Feed Polling (Backup)
  await pollRecentTradesFeed();
  tradePollingInterval = setInterval(pollRecentTradesFeed, 5000);

  // Method 2: User-Specific Activity API (Highest Reliability & Precision)
  await pollUserSpecificActivity();
  setInterval(pollUserSpecificActivity, 2000);
}

function stopTracker() {
  if (ctfContract) {
    ctfContract.removeAllListeners();
  }
  if (pollingInterval) {
    clearInterval(pollingInterval);
    pollingInterval = null;
  }
  if (tradePollingInterval) {
    clearInterval(tradePollingInterval);
    tradePollingInterval = null;
  }
}

function getTrackerStatus() {
  return {
    lastBlock: lastProcessedBlock,
    isPolling: !!pollingInterval,
    isTradeFeedPolling: !!tradePollingInterval,
    trackedWallets: activeAddresses.length,
    lastTradePollAt,
  };
}

module.exports = { startTracker, stopTracker, getTrackerStatus };
