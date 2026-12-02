const { createProbot } = require('./probot-octokit');
const logger = require('../utils/logging');

class ProbotManager {
  constructor() {
    this.instances = new Map();
  }

  async getOrCreateInstance(probotOptions, host) {
    const instanceKey = `${host}-${probotOptions.appId}`;

    if (this.instances.has(instanceKey)) {
      return this.instances.get(instanceKey);
    }

    try {
      const probot = createProbot(probotOptions);
      this.instances.set(instanceKey, probot);
      logger.info(`Created new Probot instance for host: ${host}`);
      return probot;
    } catch (error) {
      logger.error(`Error creating Probot instance for host: ${host} - ${error}`);
      throw error;
    }
  }

  getInstance(host, appId) {
    const instanceKey = `${host}-${appId}`;
    return this.instances.get(instanceKey);
  }

  async disposeInstance(host, appId) {
    const instanceKey = `${host}-${appId}`;
    const instance = this.instances.get(instanceKey);
    if (instance) {
      try {
        this.instances.delete(instanceKey);
        logger.info(`Disposed Probot instance for host: ${host}`);
      } catch (error) {
        logger.error(`Error disposing Probot instance for host: ${host} - ${error}`);
      }
    }
  }

  async disposeAll() {
    try {
      for (const [key, instance] of this.instances.entries()) {
        this.instances.delete(key);
      }
      logger.info('All Probot instances disposed');
    } catch (error) {
      logger.error(`Error disposing all Probot instances - ${error}`);
    }
  }
}

const probotManager = new ProbotManager();

process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, cleaning up Probot instances');
  await probotManager.disposeAll();
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received, cleaning up Probot instances');
  await probotManager.disposeAll();
});

module.exports = probotManager;
