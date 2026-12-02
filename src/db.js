const dotenv = require('dotenv');
const { DataSource } = require('typeorm');
const appConfig = require('./app-config');
const logger = require("./utils/logging")
const Host = require('./entities/host.entity');
const ProbotApp = require('./entities/probotapp.entity');
const Secret  = require('./entities/secret.entity');
const Organization = require('./entities/organization.entity');
const Scans = require('./entities/scans.entity');
const { ScanAudit } = require('./entities/scanAudit.entity');
const FixRequestEntity = require('./entities/fix-request.entity');

// Load environment variables if not in production
if (process.env.NODE_ENV !== 'production') {
    dotenv.config({ path: '.env' });
}

// Extract DB config from appConfig
const { host, port, user, password, database, max } = appConfig().dbConfig;

const AppDataSource = new DataSource({
    type: 'postgres',
    host,
    port,
    username: user,
    password,
    database,
    synchronize: false, // DO NOT ENABLE THIS FLAG in production
    migrationsRun: true,
    logging: false,
    entities: [Host, Organization, Secret, ProbotApp, Scans, ScanAudit, FixRequestEntity],
    migrations: ["src/migrations/**/*.js"],
    subscribers: [],
    ssl:  process.env.POSTGRES_SSL && process.env.POSTGRES_SSL === 'false' ? false : { rejectUnauthorized: false },
    extra: {
        max,
    },
});

// Database connection initialization function
const connectDatabase = async () => {
    try {
        await AppDataSource.initialize();
        logger.info(`Connection with ${database} database established successfully.`);
    } catch (error) {
        logger.error(`Error while connecting to the ${database} database: ${error instanceof Error ? `Error: ${error.message}` : error}`);
        throw error;
    }
};

// Database connection termination function
const disconnectDatabase = async () => {
    try {
        if (AppDataSource.isInitialized) {
            await AppDataSource.destroy();
            logger.info(`Connection with ${database} database closed successfully.`);
        } else {
            logger.warn(`Database connection was not initialized or already closed.`);
        }
    } catch (error) {
        console.log(error)
        logger.error(`Error while disconnecting from the ${database} database: ${error.stack || error.message || error}`);
    }
};

module.exports = {
    AppDataSource,
    connectDatabase,
    disconnectDatabase,
};
