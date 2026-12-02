const winston = require('winston');
const { AsyncLocalStorage } = require('async_hooks');
const appConfig = require('../app-config');

const asyncLocalStorage = new AsyncLocalStorage();

const logger = winston.createLogger({
    level: appConfig().logLevel || 'info',
    format: winston.format.combine(
        winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        winston.format.errors({ stack: true }),
        winston.format.printf((info) => {
            const conversationId = asyncLocalStorage.getStore() || '';
            return `${info.timestamp} [${conversationId}] ${info.level}: ${info.message}`;
        })
    ),
    transports: [
        new winston.transports.Console(),
    ],
});

logger.setConversationId = (id) => {
    asyncLocalStorage.enterWith(id || '');
};

module.exports = logger;
