const { createDeadMarketsController } = require('../../deadMarkets');

function createDeadMarketsStrategy(dependencies = {}) {
  const controller = createDeadMarketsController(dependencies);

  return {
    id: 'dead-markets',
    name: 'Dead Markets',
    category: 'resolution',
    riskLevel: 'low',
    automation: 'live',
    description:
      'Vadesi gecmis ama hâlâ sapmali fiyatla acik duran marketleri tarar ve sinyal üretir.',
    async start() {
      controller.start();
    },
    async stop() {
      controller.stop();
    },
    getRuntimeData() {
      return controller.getRuntimeData();
    },
  };
}

module.exports = { createDeadMarketsStrategy };
