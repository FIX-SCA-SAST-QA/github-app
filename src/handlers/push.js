const logger = require('../utils/logging')
const { randomUUID } = require('crypto');
const appConfig = require('../app-config');
const { shouldRunForRepository, getRepoGroupConfig, getPrimaryLanguage } = require('../utils/util');
const { getDispatchEvents, triggerDispatchEvent } = require('../dispatch-event-services/dispatch-events')
const { createInstallationAccessToken } = require('../services/github-client');
const { TriggerBy } = require('../entities/scanAudit.entity');
const { insertScanAuditDetails } = require('../services/service');

async function push(context, headers, appContext) {
    const host = headers["x-github-enterprise-host"] || appConfig().github_hostName;
    try {
        const { deleted,
            ref,
            after: sha,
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
            }
        } = context.payload;

        const default_organization_repository_name = appConfig().defaultOrganisationRepositoryName;
        logger.info(`Received push event for ${login}/${repoName} analytics_repo: ${repoName} for the analytics_host: ${host}`);

        if (type == 'User') {
            logger.info(`Skipped handling push event as ${login} account is not an organization type for the analytics_host: ${host}`);
            return;
        }

        if (deleted || archived) {
            logger.info(`Skipping processing due to deleted or archived ${login}/${repoName} analytics_repo: ${repoName} for the analytics_host: ${host}`);
            return;
        }
        const repoGroupConfig = await getRepoGroupConfig(context.octokit, context.payload.repository.owner.login, default_organization_repository_name, host);
        const excludedRepositories = [default_organization_repository_name, ...(repoGroupConfig?.exclude_repos ?? [])];
        
        if (!shouldRunForRepository(repoName, repoGroupConfig?.include_repos, excludedRepositories, host)) {
            logger.info(`Skipping processing as ${login}/${repoName} analytics_repo: ${repoName} mentioned in excluded repository config for the analytics_host: ${host}`);
            return;
        }

        const branch = ref.replace('refs/heads/', '');
        if (branch === appConfig().prBranch)
            return;

        // Generate trace ID once for all scans from this webhook
        const webhookTraceId = randomUUID();

        const dispatchEvents = await getDispatchEvents(context, branch, sha, host, appContext?.triggeredBy);
        const token = await createInstallationAccessToken(context.octokit, installationId, [repoId]);
        const dispatchEventData = {
            context,
            profile_name: repoFullName,
            webhookTraceId,
            payload: {
                token: token.data.token,
                repository: {
                    owner: login,
                    name: repoName,
                    full_name: repoFullName,
                    branch,
                    language : await getPrimaryLanguage(context.octokit, login, repoName, language, host)
                },
                workflow_name: appContext?.triggeredBy === TriggerBy.SCHEDULE ? `${repoName} - ${branch} - Scheduled` : repoName
            }
        }
        const requests = dispatchEvents.map(event => triggerDispatchEvent(event, dispatchEventData, host));
        await Promise.all(requests);
        const eventTypes = dispatchEvents.map(event => event.event_type);

        if (appContext?.triggeredBy === TriggerBy.SCHEDULE && eventTypes.length > 0) {
            insertScheduledScanAudits(context, eventTypes, appContext);
        }
        logger.info(`analytics_event_name: ${eventTypes.length == 0 ? 'No' : eventTypes} scan/scans executed on push event on ${login}/${repoName} analytics_repo: ${repoName} for the analytics_host: ${host}`);
    } catch (error) {
        logger.error(`Error while processing push event for the ${context?.payload?.repository?.owner?.login} for the analytics_host: ${host}`, error);
    }
};

function insertScheduledScanAudits(context, eventTypes = [], appContext = {}) {
    const payload = context?.payload;

    void Promise.allSettled(
        eventTypes.map((eventName) =>
            insertScanAuditDetails(payload, eventName, appContext.installationId)
        )
    ).then((results) => {
        const failedEvents = results
            .map((result, index) => ({
                eventName: eventTypes[index],
                error: result.reason?.message || result.reason,
                status: result.status,
            }))
            .filter((result) => result.status === "rejected");

        if (failedEvents.length > 0) {
            logger.error(
                `Some scheduled scan audit inserts failed. Params: ${JSON.stringify({
                    failedCount: failedEvents.length,
                    totalCount: eventTypes.length,
                    failedEvents,
                    repository: payload?.repository?.full_name,
                    sha: payload?.after || payload?.head_commit?.id,
                    installationId: appContext.installationId,
                })}`
            );
        }
    }).catch((error) => {
        logger.error(`Unexpected error while inserting scheduled scan audits. Error: ${error?.message || error}`);
    });
}

module.exports = {
    push
};