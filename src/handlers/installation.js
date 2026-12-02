const appConfig = require('../app-config');
const logger = require('../utils/logging');
const { createFork } = require('../services/github-client');
const { createInstallationMessages, createRemoveInstallationMessage } = require('../utils/kafkaMessages');
const { publishMessagesToKafka } = require('../services/kafkaProducer');
const { setupOrganizationForScan, uninstallOrganizationEvent } = require('../services/service');
const { AppStatus, Region, Status, SecretConstant, LinkStatus} = require("../constant");
const EventAnalyticsService = require('../services/event-analytics-service');

const analyticsService = new EventAnalyticsService();

async function created(context, headers) {
    const user_account_name = context?.payload?.installation?.account?.login;
    try {
        logger.info(`${appConfig().name} installed successfully on ${user_account_name}`);
        const type = context?.payload?.installation?.account?.type;
        if (type == 'User') {
            logger.info(`Skipped created action on installation event as ${user_account_name} account is not an organization type.`);
            return;
        }

        const host = headers["x-github-enterprise-host"] || appConfig().github_hostName;

        let organizationData = {
            name: context?.payload?.installation?.account?.login,
            path: context?.payload?.installation?.account?.html_url,
            appStatus: AppStatus.Installing,
            organizationId: context?.payload?.installation?.account?.id,
            appInstallationId: context?.payload?.installation?.id,
            hostName: host
        };
        const response = await setupOrganizationForScan(organizationData);
        logger.info(`Response from installation function - ${JSON.stringify(response)}`);
    } catch (error) {
        logger.error(`Error while processing created action on installation event for the ${user_account_name}`, JSON.stringify(error));
    }
}

async function deleted(context, headers) {
    const user_account_name = context?.payload?.installation?.account?.login;
    try {
        logger.info(`${appConfig().name} uninstalled successfully on ${user_account_name}`);
        const host = headers["x-github-enterprise-host"] || appConfig().github_hostName;

        let organizationData = {
            name: context?.payload?.installation?.account?.login,
            organizationId: context?.payload?.installation?.account?.id,
            appStatus: AppStatus.Uninstalled,
            appInstallationId: context?.payload?.installation.id,
            linkStatus: LinkStatus.NotLinked,
            hostName: host
        };
        const response = await uninstallOrganizationEvent(organizationData);
        logger.info(`Response from uninstallation function - ${JSON.stringify(response)}`);
    } catch (error) {
        logger.error(`Error while processing created action on uninstallation event for the ${user_account_name}`, JSON.stringify(error));
    }
}

/**
 * Produces Kafka messages for an installation event or installation_repositories event.
 * @param {*} payload the payload from the installation event or installation_repositories event
 */
async function produceKafkaInstallationMessages(payload) {
    switch (payload.action) {
        // installation events:
        case "created":
            await produceKafkaAddRepoMessages(payload.installation, payload.repositories);
            break;
        case "deleted":
            await produceKafkaRemoveInstallationMessage(payload.installation);
            break;
        // installation_repositories events:
        case "added":
            await produceKafkaAddRepoMessages(payload.installation, payload.repositories_added);
            break;
        case "removed":
            await produceKafkaRemoveRepoMessages(payload.installation, payload.repositories_removed);
            break;
    }
}

async function produceKafkaAddRepoMessages(installation, repositories) {
    logger.info(`produce add repo messages for ${installation?.account?.login} with ${repositories.length} repos.`);
    await publishMessagesToKafka(createInstallationMessages(installation, repositories, false));
}

async function produceKafkaRemoveRepoMessages(installation, repositories) {
    logger.info(`produce remove repo messages for ${installation?.account?.login} with ${repositories.length} repos.`);
    await publishMessagesToKafka(createInstallationMessages(installation, repositories, true));
}

async function produceKafkaRemoveInstallationMessage(installation) {
    logger.info(`produce remove installation message for ${installation?.account?.login}.`);
    await publishMessagesToKafka([ createRemoveInstallationMessage(installation) ]);
}

module.exports = {
    created,
    deleted,
    produceKafkaInstallationMessages,
};