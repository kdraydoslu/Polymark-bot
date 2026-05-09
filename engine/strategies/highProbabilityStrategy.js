const { createAutoBetController } = require('../../autoBet');

function createHighProbabilityStrategy(dependencies = {}) {
  const controller = createAutoBetController(dependencies);

  return {
    id: 'high-probability',
    name: 'High Probability',
    category: 'scanner',
    riskLevel: 'medium',
    automation: 'live',
    description:
      'Top volume marketleri tarar, yüksek olasilikli taraflari bulur ve minimum stake ile dener.',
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

module.exports = { createHighProbabilityStrategy };
