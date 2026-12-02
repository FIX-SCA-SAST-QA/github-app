
const appConfig = require('../app-config');
const logger = require('../utils/logging')
const { randomUUID } = require('crypto');
const { shouldRunForRepository, getRepoGroupConfig, getPrimaryLanguage, readVeracodeConfigFile } = require('../utils/util');
const { getDispatchEvents, triggerDispatchEvent } = require('../dispatch-event-services/dispatch-events');
const { createInstallationAccessToken } = require('../services/github-client');
const {TriggerBy} = require("../entities/scanAudit.entity");
const EventAnalyticsService = require('../services/event-analytics-service');

const analyticsService = new EventAnalyticsService();

async function pull(context, headers) {
const host = headers["x-github-enterprise-host"] || appConfig().github_hostName;
try {
    const { deleted,
        repository: {
            id: repoId,
            name: repoName,
            language,
            archived,
            full_name: repoFullName,
            owner: {
                login,
                type
            }
        },
        installation: {
            id: installationId
        },
        pull_request: {
            head: {
                ref: branch,
                sha
            }
        }
    } = context.payload;
    logger.info(`Received pull_request event for ${login}/${repoName} analytics_repo: ${repoName} for the analytics_host: ${host}`);

    if (type == 'User') {
        logger.info(`Skipped handling pull_request event for ${login}/${repoName} as ${login} account is not an organization type for the analytics_host: ${host}`);
        return;
    }

    if (deleted || archived) {
        logger.info(`Skipping processing due to deleted or archived ${login}/${repoName} analytics_repo: ${repoName} for the analytics_host: ${host}`);
        return;
    }
    const default_organization_repository_name = appConfig().defaultOrganisationRepositoryName;
    const repoGroupConfig = await getRepoGroupConfig(context.octokit, context.payload.repository.owner.login, default_organization_repository_name, host);
    const excludedRepositories = [default_organization_repository_name, ...(repoGroupConfig?.exclude_repos ?? [])];
    
    if (!shouldRunForRepository(repoName, repoGroupConfig?.include_repos, excludedRepositories, host)) {
        logger.info(`Skipping processing as ${login}/${repoName} analytics_repo: ${repoName} mentioned in excluded repository config for the analytics_host: ${host}`);
        return;
    }

    if (branch === appConfig().prBranch)
        return;

    // Generate span ID once for all scans from this webhook (same for all scans)
    const webhookSpanId = randomUUID();

    const dispatchEvents = await getDispatchEvents(context, branch, sha, host);
    const token = await createInstallationAccessToken(context.octokit, installationId, [repoId]);
    const dispatchEventData = {
        context,
        profile_name: repoFullName,
        webhookSpanId,
        payload: {
            token: token.data.token,
            repository: {
                owner: login,
                name: repoName,
                full_name: repoFullName,
                branch,
                language : await getPrimaryLanguage(context.octokit, login, repoName, language, host)
            },
            workflow_name: repoName
        }
    }
    const requests = dispatchEvents.map(event => triggerDispatchEvent(event, dispatchEventData, host));
    await Promise.all(requests);
    const eventTypes = dispatchEvents.map(event => event.event_type);
    logger.info(`analytics_event_name: ${eventTypes.length == 0 ? 'No' : eventTypes} scan/scans executed on pull_request event on ${login}/${repoName} analytics_repo: ${repoName} for the analytics_host: ${host}`);

    // Send analytics once per dispatch event (once per configured scan)
    try {
        const veracodeScanConfigs = await readVeracodeConfigFile(
            context.octokit,
            context,
            login,
            repoName,
            appConfig().defaultOrganisationRepositoryName,
            host
        );

        // Call analytics for each dispatch event
        for (const dispatchEvent of dispatchEvents) {
            try {
                // Extract scan type from event
                const scanTypeMap = {
                    'veracode-sast-pipeline-scan': 'veracode_static_scan',
                    'veracode-sast-policy-scan': 'veracode_static_scan',
                    'veracode-sast-sandbox-scan': 'veracode_static_scan',
                    'veracode-sca-scan': 'veracode_sca_scan',
                    'veracode-iac-secrets-scan': 'veracode_iac_secrets_scan'
                };
                const scanType = scanTypeMap[dispatchEvent.event_type] || 'veracode_static_scan';

                // Create filtered scan config for this specific dispatch event
                const scanConfigForThisEvent = {
                    [scanType]: veracodeScanConfigs[scanType] || {}
                };

                // Get veracodeOrgId from cache/DB
                const organizationId = context.payload.organization?.id || context.payload.installation?.account?.id;
                const veracodeOrgId = await analyticsService.getCachedVeracodeOrgId(organizationId);
                console.log(`[ANALYTICS] scanType: ${scanType}, organizationId: ${organizationId}, veracodeOrgId: ${veracodeOrgId || ''}`);

                // Send analytics for this scan with shared span ID (each scan gets unique trace ID)
                await analyticsService.processGitHubWebhook('pull', context.payload, scanConfigForThisEvent, 'git', null, undefined, false, veracodeOrgId, webhookSpanId);
            } catch (analyticsError) {
                logger.warn(`Analytics processing failed for ${dispatchEvent.event_type}: ${analyticsError.message}`);
            }
        }
    } catch (error) {
        logger.warn(`Failed to process analytics for pull_request event: ${error.message}`);
    }
} catch (error) {
    logger.error(`Error while processing pull_request event for the ${context?.payload?.repository?.owner?.login} for the analytics_host: ${host}`, error);
}
};
module.exports = {
    pull
};