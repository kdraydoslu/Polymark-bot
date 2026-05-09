const TelegramBot = require('node-telegram-bot-api');
const config = require('./config');
const storage = require('./storage');

const { addCategoryTracker, removeCategoryTracker, getTrackedCategories } = require('./categoryTracker');
const { searchMarkets } = require('./search');
const { redeemWinningPositions } = require('./redeem');
const { startAutoBet, stopAutoBet, runAutoBetNow, getAutoBetDetails } = require('./autoBet');

function formatStrategyList(strategySummary) {
  const lines = strategySummary.strategies.map((strategy) => {
    const flag = strategy.enabled ? '🟢 AÇIK' : '⚪ KAPALI';
    const runtimeBits = [];

    if (strategy.runtime && typeof strategy.runtime.trackedWallets === 'number') {
      runtimeBits.push(`cüzdan=${strategy.runtime.trackedWallets}`);
    }
    if (strategy.runtime && typeof strategy.runtime.visitedMarkets === 'number') {
      runtimeBits.push(`ziyaret=${strategy.runtime.visitedMarkets}`);
    }
    if (strategy.runtime && typeof strategy.runtime.tradedMarkets === 'number') {
      runtimeBits.push(`işlem=${strategy.runtime.tradedMarkets}`);
    }

    const suffix = runtimeBits.length ? `\n   └ ${runtimeBits.join(' | ')}` : '';
    return `• \`${strategy.id}\` | ${flag} | ${strategy.state}${suffix}`;
  });

  return `🧠 **Strategy Engine**\n` +
    `Toplam: ${strategySummary.total} | Aktif: ${strategySummary.enabled} | Çalışan: ${strategySummary.running}\n\n` +
    `${lines.join('\n')}`;
}

function initTelegramBot(
  onStartBotCallback,
  onTestBotCallback,
  onDirectBetCallback,
  onStatusCallback,
  strategyHandlers = {},
  commandHandlers = {}
) {
  if (!config.TELEGRAM_BOT_TOKEN || config.TELEGRAM_BOT_TOKEN === 'ur_telegram_bot_token') {
    console.warn('TELEGRAM_BOT_TOKEN is not set or keeps default value. Telegram bot will not start.');
    return null;
  }

  const bot = new TelegramBot(config.TELEGRAM_BOT_TOKEN, { polling: true });

  const originalOnText = bot.onText.bind(bot);
  bot.onText = (regex, callback) => {
    originalOnText(regex, (msg, match) => {
      if (config.ADMIN_CHAT_ID && msg.chat.id.toString() !== config.ADMIN_CHAT_ID.toString()) {
        console.warn(`[Telegram] Yetkisiz erişim engellendi: ${msg.chat.id} -> ${msg.text}`);
        return;
      }
      callback(msg, match);
    });
  };

  const originalOn = bot.on.bind(bot);
  bot.on = (event, callback) => {
    originalOn(event, (msg, metadata) => {
      if (event === 'message' && config.ADMIN_CHAT_ID && msg.chat && msg.chat.id.toString() !== config.ADMIN_CHAT_ID.toString()) {
        return;
      }
      callback(msg, metadata);
    });
  };

  bot.on('message', (msg) => {
    storage.addChatId(msg.chat.id);
  });

  bot.onText(/\/(start|help)/, (msg) => {
    const helpMessage = `🤖 **Polymarket Whale & Copy Bot**\n\n` +
      `🔎 **Cüzdan Takibi**\n` +
      `• \`/add <adres>\` - Yeni cüzdan ekle\n` +
      `• \`/remove <adres>\` - Cüzdanı takipten çıkar\n` +
      `• \`/list\` - Takip edilen cüzdanları göster\n\n` +
      `📊 **Kategori Takibi**\n` +
      `• \`/trackcategory <kategori> <min-usd>\` - Kategoride balina işlemlerini izle\n` +
      `• \`/stopcategory <kategori>\` - Kategori takibini durdur\n` +
      `• \`/listcategories\` - Aktif kategorileri göster\n\n` +
      `💸 **İşlem Komutları**\n` +
      `• \`/search <kelime>\` - Market ara ve token bul\n` +
      `• \`/bet <tokenId> buy [miktar]\` - Manuel hızlı alım\n` +
      `• \`/redeem\` - Kazanan pozisyonları tahsil et\n` +
      `• \`/autobet <on/off>\` - Legacy oto-beti aç / kapa\n\n` +
      `• \`/autobetnow\` - Hemen bir oto-bet taraması çalıştır\n` +
      `• \`/autobetstatus\` - Son oto-bet tarama sonucunu göster\n\n` +
      `🧠 **Strateji Motoru**\n` +
      `• \`/strategies\` - Tüm stratejileri listele\n` +
      `• \`/strategy <id> <on/off>\` - Stratejiyi aç / kapa\n` +
      `Örnek: \`/strategy dead-markets on\`\n\n` +
      `🛠 **Genel**\n` +
      `• \`/status\` - Botun genel durumunu göster\n` +
      `• \`/test\` - Test sinyali üret\n\n` +
      `📈 **BTC Oracle Arb Bot (5m/15m)**\n` +
      `• \`/oto on\` - Arbitraj botunu başlat ($50 farkta girer)\n` +
      `• \`/oto off\` - Arbitraj botunu durdur\n\n` +
      `💡 *Balina bildirimlerindeki hızlı komutları tek dokunuşla kullanabilirsin.*`;

    bot.sendMessage(msg.chat.id, helpMessage, { parse_mode: 'Markdown' });
  });

  bot.onText(/\/add (.+)/, (msg, match) => {
    const chatId = msg.chat.id;
    const address = match[1].trim();

    if (!/^0x[a-fA-F0-9]{40}$/.test(address)) {
      bot.sendMessage(chatId, '❌ Geçersiz Polygon/Ethereum adres formatı.');
      return;
    }

    if (storage.addAddress(address)) {
      bot.sendMessage(chatId, `✅ Takibe eklendi:\n\`${address}\``, { parse_mode: 'Markdown' });
      if (onStartBotCallback) {
        onStartBotCallback();
      }
    } else {
      bot.sendMessage(chatId, `ℹ️ Bu adres zaten takip ediliyor:\n\`${address}\``, { parse_mode: 'Markdown' });
    }
  });

  bot.onText(/\/remove (.+)/, (msg, match) => {
    const chatId = msg.chat.id;
    const address = match[1].trim();

    if (storage.removeAddress(address)) {
      bot.sendMessage(chatId, `🗑 Takipten çıkarıldı:\n\`${address}\``, { parse_mode: 'Markdown' });
      if (onStartBotCallback) {
        onStartBotCallback();
      }
    } else {
      bot.sendMessage(chatId, `ℹ️ Bu adres takip listesinde yok:\n\`${address}\``, { parse_mode: 'Markdown' });
    }
  });

  bot.onText(/\/list/, (msg) => {
    const addresses = storage.readTrackedAddresses();
    if (addresses.length === 0) {
      bot.sendMessage(msg.chat.id, '📭 Şu anda takip edilen cüzdan yok.');
      return;
    }

    bot.sendMessage(
      msg.chat.id,
      `👛 **Takip Edilen Cüzdanlar**\n\n${addresses.map((address) => `• \`${address}\``).join('\n')}`,
      { parse_mode: 'Markdown' }
    );
  });

  bot.onText(/\/status/, (msg) => {
    if (!onStatusCallback) {
      return;
    }

    const status = onStatusCallback();
    bot.sendMessage(msg.chat.id, `📡 **Bot Durumu**\n\n${status}`, { parse_mode: 'Markdown' });
  });

  bot.onText(/\/test/, (msg) => {
    bot.sendMessage(msg.chat.id, '🧪 Test sinyali işleniyor...');
    if (onTestBotCallback) {
      onTestBotCallback(msg.chat.id);
    }
  });

  bot.onText(/\/trackcategory (.+) (\d+)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const category = match[1].trim();
    const minAmount = match[2].trim();

    bot.sendMessage(chatId, `⏳ '${category}' kategorisi için güncel marketler aranıyor...`);
    const result = await addCategoryTracker(category, minAmount);
    bot.sendMessage(chatId, result);
  });

  bot.onText(/\/stopcategory (\w+)/, (msg, match) => {
    const category = match[1].trim();
    const result = removeCategoryTracker(category);
    bot.sendMessage(msg.chat.id, result);
  });

  bot.onText(/\/listcategories/, (msg) => {
    const categories = getTrackedCategories();
    if (categories.length === 0) {
      bot.sendMessage(msg.chat.id, '📭 Aktif kategori takibi bulunmuyor.');
      return;
    }

    bot.sendMessage(
      msg.chat.id,
      `📂 **Takip Edilen Kategoriler**\n\n${categories.map((category) => `• ${category}`).join('\n')}`,
      { parse_mode: 'Markdown' }
    );
  });

  bot.onText(/\/bet (0x[a-fA-F0-9]+|\d+) (buy|sell)(?: (\d+))?/, (msg, match) => {
    const chatId = msg.chat.id;
    const tokenId = match[1].trim();
    const side = match[2].trim().toLowerCase();
    const usdAmount = match[3] ? match[3].trim() : null;

    bot.sendMessage(
      chatId,
      `🚀 İşlem başlatılıyor\n\n` +
      `🎯 Token: \`${tokenId}\`\n` +
      `📌 Yön: ${side.toUpperCase()}\n` +
      `💵 Miktar: ${usdAmount ? `$${usdAmount}` : 'Varsayılan'}`,
      { parse_mode: 'Markdown' }
    );

    if (onDirectBetCallback) {
      onDirectBetCallback(tokenId, side, usdAmount);
    }
  });

  bot.onText(/\/search (.+)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const query = match[1].trim();

    bot.sendMessage(chatId, `🔍 '${query}' için marketler aranıyor...`);
    try {
      const results = await searchMarkets(query);
      if (results.length === 0) {
        bot.sendMessage(chatId, '❌ Hiç market bulunamadı.');
        return;
      }

      let message = `🔎 **Arama Sonuçları**\n\n`;
      results.slice(0, 5).forEach((market) => {
        const yesPrice = market.outcomePrices[0]
          ? (parseFloat(market.outcomePrices[0]) * 100).toFixed(1) + '%'
          : 'N/A';
        message += `🏆 **${market.question}**\n` +
          `💰 YES Fiyatı: ${yesPrice}\n` +
          `🆔 Token: \`${market.clobTokenIds[0]}\`\n` +
          `⚡ Hızlı Alım: \`/bet ${market.clobTokenIds[0]} buy\`\n\n`;
      });

      bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
    } catch (error) {
      bot.sendMessage(chatId, `❌ Arama hatası: ${error.message}`);
    }
  });

  bot.onText(/\/redeem/, async (msg) => {
    const chatId = msg.chat.id;
    bot.sendMessage(chatId, '⏳ Tamamlanan marketler kontrol ediliyor, kazançlar tahsil ediliyor...');

    try {
      const redeemed = await redeemWinningPositions();
      if (redeemed.length === 0) {
        bot.sendMessage(chatId, 'ℹ️ Tahsil edilecek kazanan pozisyon bulunamadı.');
        return;
      }

      bot.sendMessage(
        chatId,
        `✅ **Tahsil Edilen Marketler**\n\n${redeemed.map((item) => `• ${item}`).join('\n')}`,
        { parse_mode: 'Markdown' }
      );
    } catch (error) {
      bot.sendMessage(chatId, `❌ Redeem hatası: ${error.message}`);
    }
  });

  bot.onText(/\/autobet (on|off)/, (msg, match) => {
    const chatId = msg.chat.id;
    const mode = match[1].toLowerCase();
    const fallbackResult = mode === 'on' ? startAutoBet() : stopAutoBet();

    Promise.resolve(
      commandHandlers.onAutoBetToggle
        ? commandHandlers.onAutoBetToggle(mode === 'on')
        : { message: fallbackResult }
    )
      .then((result) => {
        const message = result?.message || fallbackResult;
        bot.sendMessage(chatId, `${mode === 'on' ? '🟢' : '🔴'} ${message}`);
      })
      .catch((error) => {
        bot.sendMessage(chatId, `❌ Auto-bet hatası: ${error.message}`);
      });
  });

  bot.onText(/\/autobetnow/, async (msg) => {
    const chatId = msg.chat.id;
    bot.sendMessage(chatId, '🔄 Anlık oto-bet taraması başlatılıyor...');

    try {
      const stats = commandHandlers.onAutoBetNow
        ? await commandHandlers.onAutoBetNow()
        : await runAutoBetNow();

      bot.sendMessage(
        chatId,
        `📊 **Auto-Bet Tarama Sonucu**\n\n` +
        `• Taranan market: ${stats.marketsScanned}\n` +
        `• Aday: ${stats.candidatesFound}\n` +
        `• Denenen işlem: ${stats.attempted}\n` +
        `• Başarılı: ${stats.filled}\n` +
        `• Hatalı: ${stats.failed}\n` +
        `• Not: ${stats.note}`,
        { parse_mode: 'Markdown' }
      );
    } catch (error) {
      bot.sendMessage(chatId, `❌ Auto-bet tarama hatası: ${error.message}`);
    }
  });

  bot.onText(/\/autobetstatus/, (msg) => {
    const chatId = msg.chat.id;
    const details = commandHandlers.getAutoBetDetails
      ? commandHandlers.getAutoBetDetails()
      : getAutoBetDetails();
    const stats = details.lastScanStats || {};

    bot.sendMessage(
      chatId,
      `🤖 **Auto-Bet Durumu**\n\n` +
      `• Durum: ${details.running ? 'AKTİF' : 'PASİF'}\n` +
      `• Son tarama: ${details.lastRunAt || 'Yok'}\n` +
      `• Min olasılık: ${(details.minProbability * 100).toFixed(0)}%\n` +
      `• İşlem alınan market: ${details.visitedMarkets}\n` +
      `• Son tarama aday: ${stats.candidatesFound || 0}\n` +
      `• Son tarama deneme: ${stats.attempted || 0}\n` +
      `• Son tarama başarı: ${stats.filled || 0}\n` +
      `• Not: ${stats.note || 'Yok'}`,
      { parse_mode: 'Markdown' }
    );
  });

  bot.onText(/\/strategies/, (msg) => {
    if (!strategyHandlers.getSummary) {
      bot.sendMessage(msg.chat.id, '❌ Strategy engine bağlı değil.');
      return;
    }

    bot.sendMessage(msg.chat.id, formatStrategyList(strategyHandlers.getSummary()), {
      parse_mode: 'Markdown',
    });
  });

  bot.onText(/\/strategy ([a-z0-9-]+) (on|off)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const strategyId = match[1].trim();
    const shouldEnable = match[2].trim().toLowerCase() === 'on';

    if (!strategyHandlers.toggleStrategy) {
      bot.sendMessage(chatId, '❌ Strategy engine bağlı değil.');
      return;
    }

    try {
      const strategy = await strategyHandlers.toggleStrategy(strategyId, shouldEnable);
      bot.sendMessage(
        chatId,
        `${shouldEnable ? '🟢' : '🔴'} Strategy güncellendi\n\n` +
        `🧠 ID: \`${strategy.id}\`\n` +
        `📡 Durum: ${strategy.state}`,
        { parse_mode: 'Markdown' }
      );
    } catch (error) {
      bot.sendMessage(chatId, `❌ Strategy hatası: ${error.message}`);
    }
  });

  bot.onText(/\/oto (on|off)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const shouldEnable = match[1].trim().toLowerCase() === 'on';

    if (!strategyHandlers.toggleStrategy) {
      bot.sendMessage(chatId, '❌ Strategy engine bağlı değil.');
      return;
    }

    try {
      const strategy = await strategyHandlers.toggleStrategy('btc-arb', shouldEnable);
      bot.sendMessage(
        chatId,
        `${shouldEnable ? '🟢' : '🔴'} **BTC Oracle Arb Bot** güncellendi\n\n` +
        `🧠 Modül: \`${strategy.name}\`\n` +
        `📡 Durum: ${strategy.state}`,
        { parse_mode: 'Markdown' }
      );
    } catch (error) {
      bot.sendMessage(chatId, `❌ BTC Arb hatası: ${error.message}`);
    }
  });

  return bot;
}

module.exports = { initTelegramBot };
