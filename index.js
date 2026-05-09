const config = require('./config');
const { initTelegramBot } = require('./telegram');
const storage = require('./storage');
const { initExecutor, executeCopyTrade } = require('./executor');
const {
  startCategoryListener,
  addCategoryTracker,
  removeCategoryTracker,
  getTrackedCategories,
} = require('./categoryTracker');
const { getAutoBetStatus, startAutoBet, stopAutoBet, runAutoBetNow, getAutoBetDetails } = require('./autoBet');
const { redeemWinningPositions } = require('./redeem');
const { createSignalEngine } = require('./engine');
const { searchMarkets } = require('./search');
const { createDashboardServer } = require('./dashboardServer');
const { readOrderHistory, appendOrderHistory } = require('./activityStore');
const { getPortfolioSnapshot } = require('./portfolio');

console.log('Starting Polymarket Copy Bot...');

let botInstance = null;
let signalEngine = null;

const recentTrades = new Map();
const recentSignals = [];
const COOLDOWN_MS = 1 * 60 * 1000;
const MAX_RECENT_SIGNALS = 24;

function pushRecentSignal(type, payload) {
  recentSignals.unshift({
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    type,
    timestamp: new Date().toISOString(),
    payload,
  });

  if (recentSignals.length > MAX_RECENT_SIGNALS) {
    recentSignals.length = MAX_RECENT_SIGNALS;
  }
}

async function recordOrder(entry) {
  appendOrderHistory(entry);
}

async function reloadTracker() {
  if (!signalEngine) {
    return;
  }

  const trackedAddresses = storage.readTrackedAddresses();
  console.log(`Reloading tracker for ${trackedAddresses.length} addresses.`);

  try {
    await signalEngine.stopStrategy('whale-copy');
    if (trackedAddresses.length > 0) {
      await signalEngine.startStrategy('whale-copy');
    }
  } catch (error) {
    console.error('[Index] reloadTracker error:', error.message);
  }
}

async function handleTradeSignal(signal) {
  const signalKey = `${signal.address}_${signal.tokenId}_${signal.type}`;
  const now = Date.now();

  if (recentTrades.has(signalKey)) {
    const lastTime = recentTrades.get(signalKey);
    if (now - lastTime < COOLDOWN_MS) {
      const remainingMinutes = Math.ceil((COOLDOWN_MS - (now - lastTime)) / 60000);
      console.log(
        `[X] Spam protection: ${signal.address} repeated same action on same token. Blocked for ${remainingMinutes} more min.`
      );
      return;
    }
  }

  recentTrades.set(signalKey, now);
  pushRecentSignal('trade-signal', signal);
  console.log('--- NEW TRADE SIGNAL ---', signal);

  if (botInstance) {
    const chatIds = storage.getChatIds();
    const actionText = signal.type === 'buy' ? '🟢 ALIM' : '🔴 SATIŞ TAKİBİ';
    const amountFmt = signal.amount ? (parseFloat(signal.amount) / 1000000).toFixed(2) : 'N/A';

    const message = `🚨 **Canlı İşlem Sinyali**\n\n` +
      `👤 Cüzdan: \`${signal.address}\`\n` +
      `🎯 İşlem: ${actionText}\n` +
      `🆔 Token: \`${signal.tokenId}\`\n` +
      `💰 Miktar: ~${amountFmt} pay\n` +
      `🔗 [Polygonscan'de Gör](https://polygonscan.com/tx/${signal.txHash})\n\n` +
      `⚡ **Hızlı Kopya İşlem**\n` +
      `\`/bet ${signal.tokenId} buy\``;

    chatIds.forEach((chatId) => {
      botInstance.sendMessage(chatId, message, { parse_mode: 'Markdown' });
    });
  }

  // Check market end date - skip if more than 1 day away
  try {
    // The Gamma API 'q' search is fuzzy. We need to check the results to find the exact match.
    const marketRes = await fetch(`https://gamma-api.polymarket.com/markets?active=true&limit=20&q=${signal.tokenId}`);
    if (marketRes.ok) {
      const markets = await marketRes.json();
      
      // Find the market that actually contains this tokenId in its clobTokenIds
      let market = null;
      if (Array.isArray(markets)) {
        for (const m of markets) {
          if (!m.clobTokenIds) continue;
          try {
            const ids = JSON.parse(m.clobTokenIds);
            if (ids.includes(signal.tokenId)) {
              market = m;
              break;
            }
          } catch (e) {}
        }
      }

      if (market && market.endDate) {
        const endDt = new Date(market.endDate);
        const now = new Date();
        const diffMs = endDt.getTime() - now.getTime();
        const oneDayMs = 24 * 60 * 60 * 1000;

        if (diffMs > oneDayMs) {
          console.log(`[X] Skipping market ${signal.tokenId} ("${market.question || market.title}"): End date is too far (${market.endDate})`);
          return {
            success: false,
            skipped: true,
            reason: "Market end date > 1 day away",
            tokenId: signal.tokenId
          };
        } else {
          console.log(`[V] Market check passed: "${market.question || market.title}" ends in ${Math.round(diffMs / (1000 * 60 * 60))} hours.`);
        }
      } else {
        console.warn(`[!] Market not found for token ${signal.tokenId} in top search results. Skipping filter safety check.`);
      }
    }
  } catch (err) {
    console.warn(`[Index] Could not verify end date for ${signal.tokenId}: ${err.message}`);
  }

  try {
    const execution = await executeCopyTrade(signal);
    await recordOrder({
      source: signal.source || 'whale-copy',
      status: 'filled',
      signalType: signal.type,
      tokenId: execution?.tokenId || signal.tokenId,
      requestedTokenId: signal.tokenId,
      wallet: signal.address || null,
      usdAmount: execution?.usdAmount || null,
      expectedPrice: execution?.expectedPrice || null,
      size: execution?.computedSize || null,
      txResponse: execution?.response || null,
    });
    return execution;
  } catch (error) {
    await recordOrder({
      source: signal.source || 'whale-copy',
      status: 'failed',
      signalType: signal.type,
      tokenId: signal.tokenId,
      wallet: signal.address || null,
      error: error.message,
    });

    console.error(`[Signal Execution] ${signal.source || 'whale-copy'} failed: ${error.message}`);

    if (botInstance) {
      const chatIds = storage.getChatIds();
      const message =
        `⚠️ **Otomatik İşlem Atlandı**\n\n` +
        `🎯 Token: \`${signal.tokenId}\`\n` +
        `📌 Kaynak: ${signal.source || 'unknown'}\n` +
        `🧾 Sebep: ${error.message}`;

      chatIds.forEach((chatId) => {
        botInstance.sendMessage(chatId, message, { parse_mode: 'Markdown' });
      });
    }

    return {
      success: false,
      skipped: true,
      reason: error.message,
      tokenId: signal.tokenId,
      source: signal.source || 'whale-copy',
    };
  }
}

async function triggerTestSignal(chatId) {
  const dummySignal = {
    type: 'buy',
    address: '0x1234567890abcdef1234567890abcdef12345678',
    tokenId: '934857239458723948572938475',
    amount: '1000000',
    txHash: '0xabc123testsinal',
    source: 'test-signal',
  };

  pushRecentSignal('test', dummySignal);

  if (botInstance && chatId) {
    botInstance.sendMessage(chatId, '🧪 Test sinyali üretildi, kopya akışı deneniyor...');
  }

  await handleTradeSignal(dummySignal);
  return { success: true };
}

function handleCategorySignal(signal) {
  pushRecentSignal('category-signal', signal);

  if (!botInstance) {
    return;
  }

  const chatIds = storage.getChatIds();
  const amountFmt = parseFloat(signal.amountRaw).toFixed(2);
  const sideText =
    signal.side === 'BUY' ? '🟢 ALIM' : signal.side === 'SELL' ? '🔴 SATIM' : signal.side;

  const message = `📊 **Kategori Balina Sinyali**\n\n` +
    `📂 Kategori: ${signal.category.toUpperCase()}\n` +
    `🏆 Market: ${signal.marketTitle}\n` +
    `🎯 Taraf: ${sideText}${signal.outcome ? ' - ' + signal.outcome : ''}\n` +
    `💵 Miktar: ~$${amountFmt} USDC\n` +
    `👤 Cüzdan: \`${signal.wallet}\`\n` +
    `🔗 [Polygonscan'de Gör](https://polygonscan.com/tx/${signal.txHash})\n\n` +
    `⚡ **Hızlı Kopya İşlem**\n` +
    `\`/bet ${signal.tokenId} buy\``;

  chatIds.forEach((chatId) => {
    botInstance.sendMessage(chatId, message, { parse_mode: 'Markdown' });
  });
}

async function handleDirectBet(tokenId, side, usdAmount) {
  const chatIds = storage.getChatIds();
  const signal = { type: side, tokenId, source: 'manual' };

  pushRecentSignal('manual-bet', { tokenId, side, usdAmount });

  try {
    const execution = await executeCopyTrade(signal, usdAmount);
    await recordOrder({
      source: 'manual',
      status: 'filled',
      signalType: side,
      tokenId: execution?.tokenId || tokenId,
      requestedTokenId: tokenId,
      usdAmount: execution?.usdAmount || usdAmount || null,
      expectedPrice: execution?.expectedPrice || null,
      size: execution?.computedSize || null,
      txResponse: execution?.response || null,
    });

    chatIds.forEach((chatId) => {
      botInstance.sendMessage(
        chatId,
        `✅ Manuel bet başarılı\n\n🎯 Token: \`${tokenId}\`\n📌 Yön: ${side.toUpperCase()}`,
        { parse_mode: 'Markdown' }
      );
    });
    return { success: true, tokenId, side, usdAmount, execution };
  } catch (error) {
    await recordOrder({
      source: 'manual',
      status: 'failed',
      signalType: side,
      tokenId,
      usdAmount: usdAmount || null,
      error: error.message,
    });

    chatIds.forEach((chatId) => {
      botInstance.sendMessage(chatId, `❌ Manuel bet hatası: ${error.message}`);
    });
    throw error;
  }
}

function handleStatusRequest() {
  const trackedAddresses = storage.readTrackedAddresses();
  const categories = storage.readTrackers();
  const uptime = Math.floor(process.uptime() / 60);
  const strategySummary = signalEngine ? signalEngine.getSummary() : { enabled: 0, total: 0 };
  const whaleStrategy = signalEngine ? signalEngine.getStrategy('whale-copy') : null;
  const trackerStats = whaleStrategy?.runtime?.tracker || {};

  return `⏱ Aktif süre: ${uptime} dakika\n` +
    `👛 Takip edilen cüzdan: ${trackedAddresses.length}\n` +
    `📂 Aktif kategori: ${categories.length}\n` +
    `🤖 Oto-bet: ${getAutoBetStatus()}\n` +
    `🧠 Strateji: ${strategySummary.enabled}/${strategySummary.total}\n` +
    `🛡 Spam önbelleği: ${recentTrades.size}\n` +
    `🧱 Son Polygon block: ${trackerStats.lastBlock || 'bağlanıyor...'}`;
}

async function createDashboardSnapshot() {
  let portfolio;
  try {
    portfolio = await getPortfolioSnapshot();
  } catch (error) {
    portfolio = {
      wallet: config.PROXY_WALLET_ADDRESS || null,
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
        error: error.message,
      },
    };
  }

  return {
    statusText: handleStatusRequest(),
    uptimeMinutes: Math.floor(process.uptime() / 60),
    wallets: storage.readTrackedAddresses(),
    categories: storage.readTrackers(),
    categoryLabels: getTrackedCategories(),
    strategies: signalEngine ? signalEngine.getSummary() : { total: 0, enabled: 0, running: 0, strategies: [] },
    autoBetStatus: getAutoBetStatus(),
    portfolio,
    orderHistory: readOrderHistory(),
    config: {
      maxTradeUsd: config.MAX_TRADE_USD,
      dashboardPort: config.DASHBOARD_PORT,
      proxyWalletAddress: config.PROXY_WALLET_ADDRESS,
      deadMarketsAutoExecution: String(config.DEAD_MARKETS_ENABLED).toLowerCase() === 'true',
    },
    recentSignals,
  };
}

async function main() {
  await initExecutor();

  signalEngine = createSignalEngine({
    executeTrade: executeCopyTrade,
    onTradeSignal: handleTradeSignal,
  });

  signalEngine.subscribe((signal) => {
    pushRecentSignal('strategy-signal', signal);
    console.log(
      `[SignalEngine] ${signal.strategyId} -> ${signal.type || 'signal'} ${signal.tokenId || ''}`
    );
  });

  botInstance = initTelegramBot(
    reloadTracker,
    triggerTestSignal,
    handleDirectBet,
    handleStatusRequest,
    {
      getSummary: () => signalEngine.getSummary(),
      toggleStrategy: async (id, enabled) =>
        enabled ? signalEngine.startStrategy(id) : signalEngine.stopStrategy(id),
    },
    {
      onAutoBetToggle: async (enabled) => {
        if (enabled) {
          const trackerWallets = storage.readTrackedAddresses();
          if (trackerWallets.length > 0) {
            await reloadTracker();
          }
          const message = startAutoBet();
          pushRecentSignal('autobet', {
            enabled: true,
            trackerWallets: trackerWallets.length,
            message,
          });
          return {
            message: `${message} Whale-copy tracker ${trackerWallets.length > 0 ? 'hazir' : 'icin takip edilen cüzdan yok'}.`,
          };
        }

        const message = stopAutoBet();
        pushRecentSignal('autobet', { enabled: false, message });
        return { message };
      },
      onAutoBetNow: async () => {
        const stats = await runAutoBetNow();
        pushRecentSignal('autobet-scan', stats);
        return stats;
      },
      getAutoBetDetails: () => getAutoBetDetails(),
    }
  );

  await reloadTracker();
  startCategoryListener(handleCategorySignal);

  createDashboardServer({
    port: config.DASHBOARD_PORT,
    getSnapshot: createDashboardSnapshot,
    actions: {
      search: async (query) => searchMarkets(query || ''),
      test: async () => triggerTestSignal(),
      trade: async ({ tokenId, side, usdAmount }) => handleDirectBet(tokenId, side, usdAmount),
      redeem: async () => {
        const result = await redeemWinningPositions();
        pushRecentSignal('redeem', { count: result.length, items: result });
        return result;
      },
      autobet: async (enabled) => {
        if (enabled) {
          const trackerWallets = storage.readTrackedAddresses();
          if (trackerWallets.length > 0) {
            await reloadTracker();
          }
          const message = startAutoBet();
          pushRecentSignal('autobet', { enabled: true, trackerWallets: trackerWallets.length, message });
          return {
            message: `${message} Whale-copy tracker ${trackerWallets.length > 0 ? 'hazir' : 'icin takip edilen cüzdan yok'}.`,
            status: getAutoBetStatus(),
          };
        }

        const message = stopAutoBet();
        pushRecentSignal('autobet', { enabled: false, message });
        return { message, status: getAutoBetStatus() };
      },
      toggleStrategy: async (id, enabled) => {
        const result = enabled
          ? await signalEngine.startStrategy(id)
          : await signalEngine.stopStrategy(id);
        pushRecentSignal('strategy-toggle', { id, enabled, result });
        return result;
      },
      addWallet: async (address) => {
        if (!address || !/^0x[a-fA-F0-9]{40}$/.test(address)) {
          throw new Error('Geçerli bir cüzdan adresi gir.');
        }
        const added = storage.addAddress(address);
        await reloadTracker();
        return { added, wallets: storage.readTrackedAddresses() };
      },
      removeWallet: async (address) => {
        if (!address) {
          throw new Error('Silinecek cüzdan adresi gerekli.');
        }
        const removed = storage.removeAddress(address);
        await reloadTracker();
        return { removed, wallets: storage.readTrackedAddresses() };
      },
      addCategory: async (category, minAmountUsd) => {
        if (!category) {
          throw new Error('Kategori gerekli.');
        }
        const message = await addCategoryTracker(category, minAmountUsd || 0);
        return { message, categories: storage.readTrackers() };
      },
      removeCategory: async (category) => {
        if (!category) {
          throw new Error('Silinecek kategori gerekli.');
        }
        const message = removeCategoryTracker(category);
        return { message, categories: storage.readTrackers() };
      },
    },
  });

  setInterval(() => {
    console.log('[Index] Periodic redeem check starting...');
    redeemWinningPositions().catch((error) =>
      console.error('[Index] Periodic redeem error:', error.message)
    );
  }, 24 * 60 * 60 * 1000);

  // Garbage collector for recentTrades memory leak
  setInterval(() => {
    const now = Date.now();
    let deletedCount = 0;
    for (const [key, timestamp] of recentTrades.entries()) {
      if (now - timestamp > COOLDOWN_MS) {
        recentTrades.delete(key);
        deletedCount++;
      }
    }
    if (deletedCount > 0) {
      console.log(`[GarbageCollector] Temizlenen eski son islem sayisi: ${deletedCount}`);
    }
  }, 60 * 60 * 1000); // Her saat başı çalış
}

main().catch(console.error);
