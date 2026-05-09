const storage = require('../../storage');
const { startTracker, stopTracker, getTrackerStatus } = require('../../tracker');

function createWhaleCopyStrategy({ onTradeSignal }) {
  return {
    id: 'whale-copy',
    name: 'Whale Copy',
    category: 'execution',
    riskLevel: 'medium',
    automation: 'live',
    description:
      'Takip edilen cüzdanlarin transferlerini izler, sinyal üretir ve copy-trade akişini tetikler.',
    async start() {
      const trackedAddresses = storage.readTrackedAddresses();
      stopTracker();

      if (trackedAddresses.length === 0) {
        return;
      }

      await startTracker(trackedAddresses, onTradeSignal);
    },
    async stop() {
      stopTracker();
    },
    getRuntimeData() {
      return {
        trackedWallets: storage.readTrackedAddresses().length,
        tracker: getTrackerStatus(),
      };
    },
  };
}

module.exports = { createWhaleCopyStrategy };
