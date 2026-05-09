const { ClobClient } = require('@polymarket/clob-client-v2');
const { ethers } = require('ethers');
const config = require('./config');

let clobClient;
const DEFAULT_MIN_ORDER_SIZE = 5;

function extractMinSizeFromError(message) {
  const match = String(message || '').match(/minimum:\s*(\d+)/i);
  if (!match) {
    return null;
  }

  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

function buildOrderPlan({ targetUsd, expectedPrice, minimumSize = DEFAULT_MIN_ORDER_SIZE }) {
  const safePrice = Number.isFinite(expectedPrice) && expectedPrice > 0 ? expectedPrice : 0.5;
  const desiredSize = Math.max(1, Math.floor(targetUsd / safePrice));
  const finalSize = Math.max(minimumSize, desiredSize);
  const estimatedCost = Number((finalSize * safePrice).toFixed(4));

  return {
    targetUsd,
    expectedPrice: safePrice,
    minimumSize,
    desiredSize,
    finalSize,
    estimatedCost,
    requiresMinOverride: finalSize > desiredSize,
  };
}

async function resolveClobTokenId(contractId) {
  try {
    console.log(`[Executor] Mapping Contract Token ID ${contractId} to CLOB ID...`);

    const res = await fetch(`https://gamma-api.polymarket.com/markets?active=true&limit=20&q=${contractId}`);
    if (!res.ok) {
      return contractId;
    }

    const markets = await res.json();
    for (const market of markets) {
      if (!market.clobTokenIds || !market.conditionId) {
        continue;
      }

      const clobIds = JSON.parse(market.clobTokenIds);
      const outcomes = JSON.parse(market.outcomes || '[]');
      const exactMatchIndex = clobIds.indexOf(contractId);
      if (exactMatchIndex !== -1) {
        return contractId;
      }

      for (let index = 0; index < clobIds.length; index += 1) {
        const bitmask = BigInt(1) << BigInt(index);
        const derivedHex = ethers.utils.solidityKeccak256(
          ['bytes32', 'uint256'],
          [market.conditionId, bitmask]
        );
        const derivedId = BigInt(derivedHex).toString();

        if (derivedId === contractId) {
          console.log(`[Executor] Match found! Outcome: ${outcomes[index]} (Index ${index})`);
          return clobIds[index];
        }
      }
    }

    console.warn(`[Executor] Could not resolve CLOB mapping for ${contractId}. Using original ID.`);
    return contractId;
  } catch (error) {
    console.error(`[Executor] Resolver error: ${error.message}`);
    return contractId;
  }
}

async function initExecutor() {
  if (!config.PRIVATE_KEY || config.PRIVATE_KEY === 'ur_private_key') {
    console.warn('PRIVATE_KEY is missing.');
    return;
  }

  try {
    let rpcUrl = config.POLYGON_RPC_URL;
    if (rpcUrl.startsWith('ws')) {
      rpcUrl = rpcUrl.replace(/^ws(s)?:\/\//, 'http$1://');
    }

    const provider = new ethers.providers.JsonRpcProvider(rpcUrl, 137);
    const wallet = new ethers.Wallet(config.PRIVATE_KEY, provider);
    const proxyAddress = config.PROXY_WALLET_ADDRESS;
    if (!proxyAddress) {
      console.warn('[Executor] PROXY_WALLET_ADDRESS is missing in config.');
      return;
    }

    const creds = config.CLOB_API_KEY
      ? {
          key: config.CLOB_API_KEY,
          secret: config.CLOB_SECRET,
          passphrase: config.CLOB_PASSPHRASE,
        }
      : undefined;

    console.log(`[Executor] Signer: ${wallet.address} | Account: ${proxyAddress}`);

    // CLOB V2 uses an options object for the constructor
    clobClient = new ClobClient({
      host: 'https://clob.polymarket.com',
      chain: 137,
      signer: wallet,
      creds: creds,
      signatureType: 1, // POLY_GNOSIS_SAFE
      funderAddress: proxyAddress
    });

    console.log(`Executor initialized for account (V2): ${proxyAddress}`);
  } catch (error) {
    console.error('Failed to initialize executor:', error.message);
  }
}

async function executeCopyTrade(signal, overrideUsd) {
  if (!clobClient) {
    console.log('[Executor Dummy Mode] Triggered for:', signal);
    return {
      mode: 'dummy',
      tokenId: signal.tokenId,
      side: signal.type,
      usdAmount: parseFloat(overrideUsd || config.MAX_TRADE_USD) || 1.0,
    };
  }

  let tokenId = signal.tokenId;
  console.log(`Attempting to execute copy trade! Token: ${tokenId} | Side: ${signal.type}`);

  if (tokenId.length > 30) {
    console.log(`[Executor] Resolving CLOB Token ID for ${tokenId}...`);
    tokenId = await resolveClobTokenId(tokenId);
    if (tokenId !== signal.tokenId) {
      console.log(`[Executor] Resolved to CLOB ID: ${tokenId}`);
    }
  }

  try {
    const orderSide = signal.type === 'buy' ? 'BUY' : 'SELL';
    const targetUsd = parseFloat(overrideUsd || config.MAX_TRADE_USD) || 1.0;

    let expectedPrice = 0.5;
    try {
      const midpoint = await clobClient.getMidpoint(tokenId);
      const parsedMid = parseFloat(midpoint);
      if (!Number.isNaN(parsedMid) && parsedMid > 0) {
        expectedPrice = parsedMid;
      }
    } catch (error) {
      console.log('[Executor] Midpoint unavailable, using fallback price 0.50.');
    }

    let orderPlan = buildOrderPlan({
      targetUsd,
      expectedPrice,
      minimumSize: DEFAULT_MIN_ORDER_SIZE,
    });

    console.log(
      `[Executor PreCheck] Side=${orderSide} TargetUsd=${targetUsd} Mid=${orderPlan.expectedPrice} DesiredSize=${orderPlan.desiredSize} FinalSize=${orderPlan.finalSize} EstCost=${orderPlan.estimatedCost}`
    );
    if (orderPlan.requiresMinOverride) {
      console.warn(
        `[Executor PreCheck] Minimum size is raising cost above target. Requested ~$${targetUsd}, estimated ~$${orderPlan.estimatedCost}.`
      );
    }

    // Copy trading botunda emir defterde asılı kalmamak için FOK (Fill or Kill) kullanıyoruz.
    // FOK: Emir anında dolmazsa otomatik iptal edilir.
    // Agresif fiyat: BUY için 0.97, SELL için 0.03 — piyasada neredeyse her zaman dolar.
    const aggressivePrice = orderSide === 'BUY' ? 0.97 : 0.03;

    console.log(`[Executor] FOK Order | Side=${orderSide} | Price=${aggressivePrice} | Size=${orderPlan.finalSize}`);

    const placeOrder = async (sizeToUse) => {
      const order = await clobClient.createOrder(
        {
          tokenID: tokenId,
          price: aggressivePrice,
          side: orderSide,
          size: sizeToUse,
        },
        { orderType: 'FOK' }  // Fill or Kill — anında dolar ya da iptal olur
      );

      const response = await clobClient.postOrder(order, 'FOK');
      console.log('Order posted:', JSON.stringify(response));

      if (response && (response.error || response.status >= 400)) {
        throw new Error(response.error || `CLOB Error (${response.status})`);
      }

      return response;
    };

    let response;
    try {
      response = await placeOrder(orderPlan.finalSize);
    } catch (error) {
      const minSize = extractMinSizeFromError(error.message);
      if (!minSize || minSize <= orderPlan.finalSize) {
        throw error;
      }

      orderPlan = buildOrderPlan({
        targetUsd,
        expectedPrice,
        minimumSize: minSize,
      });

      console.warn(
        `[Executor] Retrying with exchange minimum size ${minSize}. New estimated cost ~$${orderPlan.estimatedCost}.`
      );
      response = await placeOrder(orderPlan.finalSize);
    }

    console.log('Trade executed successfully!');
    return {
      mode: 'live',
      tokenId,
      originalTokenId: signal.tokenId,
      side: orderSide,
      usdAmount: targetUsd,
      expectedPrice: orderPlan.expectedPrice,
      minimumSize: orderPlan.minimumSize,
      desiredSize: orderPlan.desiredSize,
      computedSize: orderPlan.finalSize,
      estimatedCost: orderPlan.estimatedCost,
      requiresMinOverride: orderPlan.requiresMinOverride,
      response,
    };
  } catch (error) {
    console.error('Executor error during copy trade:', error.message);
    throw error;
  }
}

module.exports = { initExecutor, executeCopyTrade };
