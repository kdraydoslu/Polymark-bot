const axios = require('axios');
const { executeCopyTrade } = require('./executor');
const config = require('./config');

const POLL_INTERVAL = 10 * 60 * 1000;
const MIN_PROBABILITY = 0.85;

function parseJsonArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try {
    return JSON.parse(value);
  } catch {
    return [];
  }
}

function createAutoBetController(dependencies = {}) {
  const state = {
    interval: null,
    running: false,
    lastRunAt: null,
    lastSignal: null,
    betHistory: new Set(),
    lastScanStats: {
      marketsScanned: 0,
      candidatesFound: 0,
      attempted: 0,
      filled: 0,
      failed: 0,
      skippedVisited: 0,
      skippedInvalid: 0,
      note: 'Henüz tarama yapılmadı.',
    },
  };

  const executeTrade = dependencies.executeTrade || executeCopyTrade;
  const emitSignal = dependencies.emitSignal || (() => {});

  async function runCycle() {
    console.log('[AutoBet] Scanning for high probability markets (>85%)...');
    state.lastRunAt = new Date().toISOString();

    const stats = {
      marketsScanned: 0,
      candidatesFound: 0,
      attempted: 0,
      filled: 0,
      failed: 0,
      skippedVisited: 0,
      skippedInvalid: 0,
      note: '',
    };

    try {
      const response = await axios.get(
        'https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=50&order=volume&ascending=false'
      );
      const markets = response.data;

      if (!Array.isArray(markets)) {
        stats.note = 'Market listesi dizi dönmedi.';
        state.lastScanStats = stats;
        return stats;
      }

      stats.marketsScanned = markets.length;

      for (const market of markets) {
        if (!market.active || market.closed || !market.clobTokenIds) {
          stats.skippedInvalid += 1;
          continue;
        }

        if (state.betHistory.has(market.id)) {
          stats.skippedVisited += 1;
          continue;
        }

        const prices = parseJsonArray(market.outcomePrices);
        const clobIds = parseJsonArray(market.clobTokenIds);
        const outcomes = parseJsonArray(market.outcomes);

        for (let i = 0; i < prices.length; i += 1) {
          const probability = parseFloat(prices[i]);
          const tokenId = clobIds[i];

          if (!tokenId || Number.isNaN(probability) || probability < MIN_PROBABILITY || probability >= 0.98) {
            continue;
          }

          stats.candidatesFound += 1;

          const signal = {
            type: 'buy',
            tokenId,
            amount: config.MAX_TRADE_USD || 1,
            marketId: market.id,
            marketQuestion: market.question,
            outcome: outcomes[i],
            probability,
            source: 'high-probability',
          };

          emitSignal(signal);
          state.lastSignal = signal;
          stats.attempted += 1;

          try {
            await executeTrade(signal);
            stats.filled += 1;
            state.betHistory.add(market.id);
            console.log(
              `[AutoBet] Success: ${market.question} -> ${outcomes[i]} (${(probability * 100).toFixed(1)}%)`
            );
          } catch (error) {
            stats.failed += 1;
            console.error(`[AutoBet] Trade failed: ${error.message}`);
          }
        }
      }

      stats.note = stats.candidatesFound
        ? `Aday bulundu: ${stats.candidatesFound}`
        : 'Eşiklere uyan aday market bulunamadı.';
      state.lastScanStats = stats;
      return stats;
    } catch (error) {
      stats.note = `Tarama hatası: ${error.message}`;
      state.lastScanStats = stats;
      console.error('[AutoBet] Error in scan cycle:', error.message);
      return stats;
    }
  }

  function start() {
    if (state.interval) return false;
    state.running = true;
    runCycle();
    state.interval = setInterval(runCycle, POLL_INTERVAL);
    return true;
  }

  function stop() {
    if (state.interval) {
      clearInterval(state.interval);
      state.interval = null;
    }
    state.running = false;
  }

  function getRuntimeData() {
    return {
      running: state.running,
      pollIntervalMs: POLL_INTERVAL,
      minProbability: MIN_PROBABILITY,
      visitedMarkets: state.betHistory.size,
      lastRunAt: state.lastRunAt,
      lastSignal: state.lastSignal,
      lastScanStats: state.lastScanStats,
    };
  }

  return { start, stop, getRuntimeData, runCycle };
}

let singletonController;

function ensureSingleton() {
  if (!singletonController) {
    singletonController = createAutoBetController();
  }
  return singletonController;
}

function startAutoBet() {
  const controller = ensureSingleton();
  return controller.start()
    ? 'Auto-bet system started. Scanning every 10 minutes for >85% probability markets.'
    : 'Auto-bet is already running.';
}

function stopAutoBet() {
  const controller = ensureSingleton();
  controller.stop();
  return 'Auto-bet system stopped.';
}

function getAutoBetStatus() {
  const controller = ensureSingleton();
  return controller.getRuntimeData().running ? 'ACTIVE (Scanning >85% markets)' : 'INACTIVE';
}

async function runAutoBetNow() {
  const controller = ensureSingleton();
  return controller.runCycle();
}

function getAutoBetDetails() {
  const controller = ensureSingleton();
  return controller.getRuntimeData();
}

module.exports = {
  createAutoBetController,
  startAutoBet,
  stopAutoBet,
  getAutoBetStatus,
  runAutoBetNow,
  getAutoBetDetails,
};
