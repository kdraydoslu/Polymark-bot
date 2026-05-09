const { SignalEngine } = require('./signalEngine');
const { STRATEGY_CATALOG } = require('./strategies/catalog');
const { createWhaleCopyStrategy } = require('./strategies/whaleCopyStrategy');
const { createHighProbabilityStrategy } = require('./strategies/highProbabilityStrategy');
const { createDeadMarketsStrategy } = require('./strategies/deadMarketsStrategy');
const { createBtcArbStrategy } = require('./strategies/btcArbStrategy');

function createSignalEngine(dependencies = {}) {
  const engine = new SignalEngine(dependencies);

  engine.registerStrategy(createWhaleCopyStrategy(dependencies));
  engine.registerStrategy(createHighProbabilityStrategy(dependencies));
  engine.registerStrategy(createDeadMarketsStrategy(dependencies));
  engine.registerStrategy(createBtcArbStrategy(dependencies));

  for (const strategy of STRATEGY_CATALOG) {
    if (engine.getStrategy(strategy.id)) {
      continue;
    }

    engine.registerStrategy({
      ...strategy,
      async start() {
        throw new Error('This strategy is planned but not implemented yet.');
      },
      async stop() {},
    });
  }

  return engine;
}

module.exports = { createSignalEngine, STRATEGY_CATALOG };
