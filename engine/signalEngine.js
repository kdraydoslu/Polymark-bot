class SignalEngine {
  constructor(dependencies = {}) {
    this.dependencies = dependencies;
    this.strategies = new Map();
    this.listeners = new Set();
  }

  registerStrategy(strategy) {
    if (!strategy || !strategy.id) {
      throw new Error('Strategy must include an id.');
    }

    this.strategies.set(strategy.id, {
      enabled: false,
      state: 'stopped',
      lastError: null,
      lastStartedAt: null,
      lastStoppedAt: null,
      ...strategy,
    });
  }

  async startStrategy(id) {
    const strategy = this.strategies.get(id);
    if (!strategy) {
      throw new Error(`Unknown strategy: ${id}`);
    }

    if (strategy.enabled) {
      return this.serializeStrategy(strategy);
    }

    strategy.enabled = true;
    strategy.state = 'starting';
    strategy.lastError = null;

    try {
      if (typeof strategy.start === 'function') {
        await strategy.start(this.createContext(id));
      }
      strategy.state = 'running';
      strategy.lastStartedAt = new Date().toISOString();
      return this.serializeStrategy(strategy);
    } catch (error) {
      strategy.enabled = false;
      strategy.state = 'error';
      strategy.lastError = error.message;
      throw error;
    }
  }

  async stopStrategy(id) {
    const strategy = this.strategies.get(id);
    if (!strategy) {
      throw new Error(`Unknown strategy: ${id}`);
    }

    if (!strategy.enabled && strategy.state === 'stopped') {
      return this.serializeStrategy(strategy);
    }

    strategy.enabled = false;
    strategy.state = 'stopping';

    try {
      if (typeof strategy.stop === 'function') {
        await strategy.stop(this.createContext(id));
      }
      strategy.state = 'stopped';
      strategy.lastStoppedAt = new Date().toISOString();
      return this.serializeStrategy(strategy);
    } catch (error) {
      strategy.state = 'error';
      strategy.lastError = error.message;
      throw error;
    }
  }

  createContext(strategyId) {
    return {
      ...this.dependencies,
      strategyId,
      emitSignal: (signal) => this.emitSignal(strategyId, signal),
    };
  }

  emitSignal(strategyId, signal) {
    const payload = {
      strategyId,
      timestamp: new Date().toISOString(),
      ...signal,
    };

    for (const listener of this.listeners) {
      listener(payload);
    }
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getStrategy(id) {
    return this.serializeStrategy(this.strategies.get(id));
  }

  listStrategies() {
    return Array.from(this.strategies.values()).map((strategy) =>
      this.serializeStrategy(strategy)
    );
  }

  getSummary() {
    const strategies = this.listStrategies();
    return {
      total: strategies.length,
      enabled: strategies.filter((strategy) => strategy.enabled).length,
      running: strategies.filter((strategy) => strategy.state === 'running').length,
      strategies,
    };
  }

  serializeStrategy(strategy) {
    if (!strategy) {
      return null;
    }

    const runtime =
      typeof strategy.getRuntimeData === 'function' ? strategy.getRuntimeData() : {};

    return {
      id: strategy.id,
      name: strategy.name,
      description: strategy.description,
      category: strategy.category,
      riskLevel: strategy.riskLevel,
      automation: strategy.automation,
      enabled: strategy.enabled,
      state: strategy.state,
      lastError: strategy.lastError,
      lastStartedAt: strategy.lastStartedAt,
      lastStoppedAt: strategy.lastStoppedAt,
      runtime,
    };
  }
}

module.exports = { SignalEngine };
