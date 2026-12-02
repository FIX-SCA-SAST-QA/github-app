const appConfig = require("../app-config");
const { randomUUID } = require('crypto');
const { shouldRunForRepository, getPrimaryLanguage, getRepoGroupConfig, readVeracodeConfigFile } = require("../utils/util");
const { triggerDispatchEvent } = require("../dispatch-event-services/dispatch-events");
const { createInstallationAccessToken, getRepoDetails } = require("../services/github-client");
const { getIssueEvents } = require("../dispatch-event-services/issue-events");
const logger = require("../utils/logging");
const EventAnalyticsService = require("../services/event-analytics-service");

const analyticsService = new EventAnalyticsService();

async function getIssueHandler(context, headers) {
  const host = headers["x-github-enterprise-host"] || appConfig().github_hostName;
  try {
    const {
      repository: {
        id: repoId,
        name: repoName,
        full_name: repoFullName,
        language,
        owner: { login },
      },
      installation: { id: installationId },
    } = context.payload;

    logger.info(`Received Issues event for ${login}/${repoName} analytics_repo: ${repoName} for the analytics_host: ${host}`);

    const default_organization_repository_name = appConfig().defaultOrganisationRepositoryName;
    const repoGroupConfig = await getRepoGroupConfig(context.octokit, context.payload.repository.owner.login, default_organization_repository_name, host);
    const excludedRepositories = [default_organization_repository_name, ...(repoGroupConfig?.exclude_repos ?? [])];

    if (!shouldRunForRepository(repoName, repoGroupConfig?.include_repos, excludedRepositories, host)) {
      logger.info(`Skipping processing as ${login}/${repoName} analytics_repo: ${repoName} mentioned in excluded repository config for the analytics_host: ${host}`);
      return;
    }

    // Get repository IDs for the scan repo and the veracode workflow repo for restricted token access
    let repositoryIds = [];
    try {
      const veracodeRepo = await getRepoDetails(context.octokit, login, default_organization_repository_name);
      repositoryIds = [repoId, veracodeRepo.data.id];
      logger.info(`Restricting installation token access to repositories: [${repoId}, ${veracodeRepo.data.id}]`);
    } catch (error) {
      logger.warn(`Failed to get veracode repo ID for ${login}/${default_organization_repository_name}: ${error.message}. Fallback to generate a token with access to just repo ${repoFullName}.`);
      repositoryIds = [repoId]
    }

    // Generate span ID once for all scans from this webhook (same for all scans)
    const webhookSpanId = randomUUID();

    const token = await createInstallationAccessToken(context.octokit, installationId, repositoryIds);
    const dispatchEvents = await getIssueEvents(context, host);
    const primaryLanguage = await getPrimaryLanguage(context.octokit, login, repoName, language);
    const requests = dispatchEvents.map(event => {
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
            language: primaryLanguage,
            branch: event.branch,
          },
          policy_name: event.policy_name,
          workflow_name: repoName
        },
      };
      return triggerDispatchEvent(event, dispatchEventData, host);
    });
    await Promise.all(requests);
    const eventTypes = dispatchEvents.map(event => event.event_type);
    logger.info(`analytics_event_name: ${eventTypes.length == 0 ? 'No' : eventTypes} scan/scans executed on ${context.name} event on ${login}/${repoName} analytics_repo: ${repoName} for the analytics_host: ${host}`);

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

      // Determine context: is this from an issue or a PR?
      const isPullRequestContext = !!context.payload.pull_request;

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

          // Check if this is a fix event (fix-for-sca happens on pull requests)
          const isFixEvent = dispatchEvent.event_type === 'veracode-fix-for-sca';

          // Determine event type and trigger type based on context
          let eventType, triggerType;
          if (isFixEvent || isPullRequestContext) {
            eventType = 'pull'; // PR context for fix-for-sca or PR comments
            triggerType = 'git'; // PR-based dispatch
          } else {
            eventType = 'issue'; // Issue context
            triggerType = 'onDemand'; // Issue comment is user-initiated on-demand
          }

          // Get veracodeOrgId from cache/DB
          const organizationId = context.payload.organization?.id || context.payload.installation?.account?.id;
          const veracodeOrgId = await analyticsService.getCachedVeracodeOrgId(organizationId);
          console.log(`[ANALYTICS] eventType: ${eventType}, scanType: ${scanType}, organizationId: ${organizationId}, veracodeOrgId: ${veracodeOrgId || ''}`);

          // Send analytics for this scan with shared span ID (each scan gets unique trace ID)
          await analyticsService.processGitHubWebhook(eventType, context.payload, scanConfigForThisEvent, triggerType, null, undefined, isFixEvent, veracodeOrgId, webhookSpanId);
        } catch (analyticsError) {
          logger.warn(`Analytics processing failed for ${dispatchEvent.event_type}: ${analyticsError.message}`);
        }
      }
    } catch (error) {
      logger.warn(`Failed to process analytics for issue event: ${error.message}`);
    }
  } catch (error) {
    logger.error(`Error while processing issues event for the ${context?.payload?.repository?.owner?.login} for the analytics_host: ${host}`, error);
  }
}
module.exports = {
  getIssueHandler,
};
