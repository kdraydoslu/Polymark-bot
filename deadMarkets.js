const axios = require('axios');
const config = require('./config');
const { executeCopyTrade } = require('./executor');

const POLL_INTERVAL = 15 * 60 * 1000;

function parseJsonArray(value) {
  if (!value) {
    return [];
  }

  if (Array.isArray(value)) {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch (error) {
    return [];
  }
}

function getHoursSince(dateString) {
  if (!dateString) {
    return null;
  }

  const timestamp = Date.parse(dateString);
  if (Number.isNaN(timestamp)) {
    return null;
  }

  return (Date.now() - timestamp) / (1000 * 60 * 60);
}

function createDeadMarketsController(dependencies = {}) {
  const state = {
    interval: null,
    running: false,
    lastRunAt: null,
    lastSignal: null,
    scannedMarkets: 0,
    tradedMarketIds: new Set(),
  };

  const executeTrade = dependencies.executeTrade || executeCopyTrade;
  const emitSignal = dependencies.emitSignal || (() => {});

  async function runCycle() {
    console.log('[DeadMarkets] Scanning for stale post-expiry markets...');
    state.lastRunAt = new Date().toISOString();

    try {
      const response = await axios.get('https://gamma-api.polymarket.com/markets', {
        params: {
          active: true,
          closed: false,
          limit: config.DEAD_MARKETS_SCAN_LIMIT,
          order: 'end_date',
          ascending: true,
        },
      });

      const markets = Array.isArray(response.data) ? response.data : [];
      state.scannedMarkets = markets.length;

      for (const market of markets) {
        const hoursPastEnd = getHoursSince(market.endDate || market.endDateIso);
        if (
          hoursPastEnd === null ||
          hoursPastEnd < config.DEAD_MARKETS_MIN_HOURS_PAST_END ||
          state.tradedMarketIds.has(market.id)
        ) {
          continue;
        }

        const prices = parseJsonArray(market.outcomePrices);
        const clobTokenIds = parseJsonArray(market.clobTokenIds);
        const outcomes = parseJsonArray(market.outcomes);

        for (let i = 0; i < prices.length; i += 1) {
          const probability = parseFloat(prices[i]);
          const tokenId = clobTokenIds[i];

          if (
            !tokenId ||
            Number.isNaN(probability) ||
            probability < config.DEAD_MARKETS_MIN_PRICE ||
            probability > config.DEAD_MARKETS_MAX_PRICE
          ) {
            continue;
          }

          const signal = {
            type: 'buy',
            tokenId,
            amount: config.MAX_TRADE_USD || 1,
            marketId: market.id,
            marketQuestion: market.question,
            outcome: outcomes[i],
            probability,
            hoursPastEnd: Number(hoursPastEnd.toFixed(2)),
            source: 'dead-markets',
          };

          emitSignal(signal);
          state.lastSignal = signal;

          try {
            if (String(config.DEAD_MARKETS_ENABLED).toLowerCase() === 'true') {
              await executeTrade(signal);
              console.log(
                `[DeadMarkets] Trade sent: ${market.question} -> ${outcomes[i]} (${(probability * 100).toFixed(1)}%) ${signal.hoursPastEnd}h past end`
              );
            } else {
              console.log(
                `[DeadMarkets] Signal only: ${market.question} -> ${outcomes[i]} (${(probability * 100).toFixed(1)}%) ${signal.hoursPastEnd}h past end`
              );
            }

            state.tradedMarketIds.add(market.id);
          } catch (error) {
            console.error(`[DeadMarkets] Trade failed: ${error.message}`);
          }

          break;
        }
      }
    } catch (error) {
      console.error('[DeadMarkets] Error in scan cycle:', error.message);
    }
  }

  function start() {
    if (state.interval) {
      return false;
    }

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
      scanLimit: config.DEAD_MARKETS_SCAN_LIMIT,
      minHoursPastEnd: config.DEAD_MARKETS_MIN_HOURS_PAST_END,
      priceWindow: [config.DEAD_MARKETS_MIN_PRICE, config.DEAD_MARKETS_MAX_PRICE],
      autoExecution: String(config.DEAD_MARKETS_ENABLED).toLowerCase() === 'true',
      scannedMarkets: state.scannedMarkets,
      tradedMarkets: state.tradedMarketIds.size,
      lastRunAt: state.lastRunAt,
      lastSignal: state.lastSignal,
    };
  }

  return { start, stop, getRuntimeData };
}

module.exports = { createDeadMarketsController };
