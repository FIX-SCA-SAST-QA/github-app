const logger = require('../utils/logging');

async function marketplacePurchase(context) {
    logger.info(`marketplace Purchase event triggered ${context}`);
};

module.exports = {
    marketplacePurchase
};