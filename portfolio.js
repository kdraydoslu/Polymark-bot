const axios = require('axios');
const config = require('./config');

function asNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function getPortfolioSnapshot() {
  if (!config.PROXY_WALLET_ADDRESS) {
    return {
      wallet: null,
      positions: [],
      summary: {
        openPositions: 0,
        winners: 0,
        losers: 0,
        totalSize: 0,
        totalCurrentValue: 0,
        realizedPnl: 0,
        unrealizedPnl: 0,
        totalPnl: 0,
      },
    };
  }

  const url = `https://gamma-api.polymarket.com/positions?user=${config.PROXY_WALLET_ADDRESS}`;
  const response = await axios.get(url, { timeout: 30000 });
  const rawPositions = Array.isArray(response.data) ? response.data : [];

  const positions = rawPositions
    .filter((item) => asNumber(item.size) > 0)
    .map((item) => {
      const size = asNumber(item.size);
      const avgPrice = asNumber(item.avgPrice || item.averagePrice || item.price);
      const initialValue = asNumber(item.initialValue || (size * avgPrice));
      const currentValue = asNumber(item.currentValue || item.cashPnl + initialValue);
      const cashPnl = asNumber(item.cashPnl);
      const percentPnl = asNumber(item.percentPnl);
      const unrealizedPnl = currentValue - initialValue;

      return {
        marketTitle: item.marketTitle || item.title || 'Unknown',
        outcome: item.outcome || item.side || '',
        size,
        avgPrice,
        initialValue,
        currentValue,
        cashPnl,
        percentPnl,
        unrealizedPnl,
        conditionId: item.conditionId || null,
        tokenId: item.asset || item.tokenId || null,
      };
    });

  const summary = positions.reduce(
    (acc, item) => {
      acc.openPositions += 1;
      acc.totalSize += item.size;
      acc.totalCurrentValue += item.currentValue;
      acc.realizedPnl += item.cashPnl;
      acc.unrealizedPnl += item.unrealizedPnl;
      if ((item.cashPnl || item.percentPnl || item.unrealizedPnl) > 0) {
        acc.winners += 1;
      } else if ((item.cashPnl || item.percentPnl || item.unrealizedPnl) < 0) {
        acc.losers += 1;
      }
      return acc;
    },
    {
      openPositions: 0,
      winners: 0,
      losers: 0,
      totalSize: 0,
      totalCurrentValue: 0,
      realizedPnl: 0,
      unrealizedPnl: 0,
      totalPnl: 0,
    }
  );

  summary.totalPnl = summary.realizedPnl + summary.unrealizedPnl;

  return {
    wallet: config.PROXY_WALLET_ADDRESS,
    positions,
    summary,
  };
}

module.exports = { getPortfolioSnapshot };
