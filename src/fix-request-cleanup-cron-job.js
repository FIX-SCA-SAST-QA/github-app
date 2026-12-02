const logger = require('./utils/logging');
const { connectDatabase, disconnectDatabase } = require('./db');
const { deleteExpiredFixRequests } = require('./services/fixRequestRepository');
require('dotenv').config();

(async () => {
    let dbConnected = false;

    try {
        logger.info('[FIX_REQUEST_CLEANUP_JOB] Starting');

        await connectDatabase();
        dbConnected = true;

        const deletedCount = await deleteExpiredFixRequests();
        logger.info(`[FIX_REQUEST_CLEANUP_JOB] Completed: ${deletedCount} expired records deleted`);
    } catch (error) {
        logger.error(`[FIX_REQUEST_CLEANUP_JOB] Failed: ${error.message}\n${error.stack}`);
        process.exitCode = 1;
    } finally {
        if (dbConnected) {
            try {
                await disconnectDatabase();
            } catch (disconnectError) {
                logger.error(`[FIX_REQUEST_CLEANUP_JOB] Failed to close database connection: ${disconnectError.message}`);
            }
        }

        process.exit(process.exitCode || 0);
    }
})();
