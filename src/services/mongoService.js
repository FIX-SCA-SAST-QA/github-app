const {connectToDatabase} = require('../utils/mongodb');
const logger = require('../utils/logging');

async function getOrgIdByScmAppId(appId) {
    const database = await connectToDatabase();
    const scmAppCollection = database.collection('scmApplication');
    const scmApplication = await scmAppCollection.findOne({scmAppInstallId: String(appId)});
    if (!scmApplication) {
        throw new Error(`SCM application installation id ${appId} not found`);
    }
    const orgUUId = scmApplication.veracodeOrgUUId;
    if (!orgUUId) {
        throw new Error(`Veracode Org UUId not found for installation id ${appId}`);
    }
    return orgUUId;
}

/**
 * Retrieves scmApplicationId by SCM application installation ID with retry logic
 * Retries because scmApplication is created asynchronously via Kafka consumer
 * @param {string|number} appId - SCM application installation ID
 * @param {number} maxRetries - Number of retry attempts (default: 5)
 * @param {number} delayMs - Delay between retries in milliseconds (default: 500ms)
 * @returns {Promise<string|null>} MongoDB ObjectId as string or null if not found/error
 */
async function getScmAppIdByInstallationId(appId, maxRetries = 5, delayMs = 500) {
    const database = await connectToDatabase();
    const scmAppCollection = database.collection('scmApplication');

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            const scmApplication = await scmAppCollection.findOne({scmAppInstallId: String(appId)});

            if (!scmApplication) {
                if (attempt < maxRetries) {
                    logger.debug(`SCM application not found for appId: ${appId}, retrying (attempt ${attempt}/${maxRetries})...`);
                    await new Promise(resolve => setTimeout(resolve, delayMs));
                    continue;
                } else {
                    logger.warn(`SCM application not found for appId: ${appId} after ${maxRetries} attempts`);
                    return null;
                }
            }

            const scmAppId = scmApplication._id.toString();
            logger.info(`Found scmAppId: ${scmAppId} for appId: ${appId} (attempt ${attempt}/${maxRetries})`);
            return scmAppId;
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';

            if (attempt < maxRetries) {
                logger.debug(`Error fetching scmApplication (attempt ${attempt}/${maxRetries}): ${errorMessage}`);
                await new Promise(resolve => setTimeout(resolve, delayMs));
            } else {
                logger.error(`Failed to fetch scmApplication for appId: ${appId} after ${maxRetries} attempts`, error);
                return null;
            }
        }
    }
}

async function getScmApplicationsByOrgAndUser(veracodeOrgId, veracodeUserId) {
    try {
        const database = await connectToDatabase();
        const scmAppCollection = database.collection('scmApplication');
        const scmApplications = await scmAppCollection.find({
            veracodeOrgId: veracodeOrgId,
            veracodeUserId: veracodeUserId
        }).toArray();

        if (!scmApplications || scmApplications.length === 0) {
            logger.info(`No SCM applications found for veracodeOrgId: ${veracodeOrgId}, veracodeUserId: ${veracodeUserId}`);
            return [];
        }

        logger.info(`Found ${scmApplications.length} SCM applications for veracodeOrgId: ${veracodeOrgId}, veracodeUserId: ${veracodeUserId}`);
        return scmApplications;
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        logger.error(`Error fetching SCM applications for veracodeOrgId: ${veracodeOrgId}, veracodeUserId: ${veracodeUserId}. Error: ${errorMessage}`, error);
        throw error;
    }
}

async function getScmAppIdsByOrganizationIds(organizationIds) {
    try {
        const database = await connectToDatabase();
        const scmAppCollection = database.collection('scmApplication');
        const scmApplications = await scmAppCollection.find({
            scmOrganizationId: { $in: organizationIds }
        }).toArray();

        if (!scmApplications || scmApplications.length === 0) {
            logger.info(`No SCM applications found for organizationIds: ${JSON.stringify(organizationIds)}`);
            return new Map();
        }

        // Create a Map with organizationId as key and scmAppId as value for O(1) lookups
        const scmAppIdMap = new Map(
            scmApplications.map(app => [app.scmOrganizationId, app._id.toString()])
        );

        logger.info(`Found ${scmApplications.length} SCM applications for organizationIds: ${JSON.stringify(organizationIds)}`);
        return scmAppIdMap;
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        logger.error(`Error fetching SCM applications for organizationIds: ${JSON.stringify(organizationIds)}. Error: ${errorMessage}`, error);
        throw error;
    }
}

module.exports = {getOrgIdByScmAppId, getScmAppIdByInstallationId, getScmApplicationsByOrgAndUser, getScmAppIdsByOrganizationIds};