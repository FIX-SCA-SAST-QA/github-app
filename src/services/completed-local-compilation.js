const appConfig = require("../app-config");
const { updateChecksForCompletedSastScan } = require('./check-services/update-checks-with-artifact');
const {triggerDispatchEvent} = require('../dispatch-event-services/dispatch-events')
const { createInstallationAccessToken } = require("../services/github-client");
const { updateCheck } = require('./github-client');
const logger = require('../utils/logging');
const { readVeracodeConfigFile, getPrimaryLanguage, convertStringToArray} = require('../utils/util');
const annotationObj = require('../utils/annotationValues');

async function updateChecksForCompletedLocalCompilation (run, context, artifacts, host) {
/** Actual logic */
const {
  repository: {
    id: repoId,
    name: repoName,
    language,
    full_name: repoFullName,
    owner: { login },
  },
  installation: { id: installationId },
} = context.payload;
const default_organization_repository_name = appConfig().defaultOrganisationRepositoryName;
try {
    /** Invoke the new dispatch event for processing the artifact */
    const token = await createInstallationAccessToken(context.octokit, installationId, [repoId]);
    const subsequentScanType = run.check_run_type.substring(27);
    let scanType;

    if (['veracode-sast-sandbox-scan', 'veracode-sast-pipeline-scan', 'veracode-sast-policy-scan'].includes(subsequentScanType))
      scanType = 'veracode_static_scan';
    else if (subsequentScanType == 'veracode-sca-scan')
      scanType = 'veracode_sca_scan';
    else if (subsequentScanType == 'veracode-iac-secrets-scan')
      scanType = 'veracode_iac_secrets_scan'
    else
      logger.info(`Unable to determine the scan type during local compilation completed event on ${login}/${repoName} analytics_repo: ${repoName} for the analytics_host: ${host}`);

    let veracodeScanConfigs = await readVeracodeConfigFile(context.octokit, context, login, repoName, default_organization_repository_name, host);
    let defaultRunner = convertStringToArray(veracodeScanConfigs?.["default"]?.runs_on ?? appConfig().defaultRunner);
    let buildRunsOnRunner = convertStringToArray(veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.runs_on) ?? defaultRunner;
    let debug = veracodeScanConfigs?.["debug"] ?? false;

    const dispatchEvents = {
      default_runs_on: defaultRunner,
      debug: debug,
      sha: run.sha,
      event_type: subsequentScanType,
      repository: appConfig().defaultOrganisationRepositoryName,
      event_trigger: `binary-ready-${subsequentScanType}`,
      policy_name: veracodeScanConfigs[scanType]?.policy,
      profile_name: veracodeScanConfigs[scanType]?.profile ?? repoFullName,
      create_code_scanning_alert: veracodeScanConfigs[scanType].create_code_scanning_alert ?? false,
      create_issue: veracodeScanConfigs[scanType].create_issue ?? false,
      break_build_policy_findings: veracodeScanConfigs[scanType].break_build_policy_findings ?? true,
      break_build_on_error: veracodeScanConfigs[scanType].break_build_on_error ?? false,
      filter_mitigated_flaws: veracodeScanConfigs[scanType].filter_mitigated_flaws ?? true,
      artifact_file: veracodeScanConfigs[scanType].artifact_file ?? './',
      sandbox_scan: {
        execute_remove_sandbox_action: (run.issue_trigger_flow == 'false') ? true : false,
        branch: run.branch
      },
      build_runs_on: buildRunsOnRunner,
      build_packager_image: veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.packager_image,
      build_predependency_command: veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.predependency_command,
      ruby_version: veracodeScanConfigs?.["actions"]?.["ruby"]?.version,
      bundle_version: veracodeScanConfigs?.["actions"]?.["ruby"]?.bundle
    };
    if(!appConfig().policyNames.includes(veracodeScanConfigs[scanType]?.policy)){
      dispatchEvents.break_build_invalid_policy = veracodeScanConfigs[scanType]?.break_build_invalid_policy;
      dispatchEvents.annotationObj = await annotationObj(context.octokit, login, appConfig().defaultBranch, host);
    }

    const dispatchEventData = {
      context,
      profile_name: repoFullName,
      payload: {
        run_id: context.payload.workflow_run.id,
        token: token.data.token,
        repository: {
          owner: login,
          name: repoName,
          full_name: repoFullName,
          branch: run.branch,
          language: await getPrimaryLanguage(context.octokit, login, repoName, language)
        },
        workflow_name: repoName
      },
    };
    const requests = [dispatchEvents].map(event => {
        return triggerDispatchEvent(event, dispatchEventData, host);
    });
    await Promise.all(requests);
    logger.info(`analytics_scan_type: ${subsequentScanType} scan/scans executed on analytics_event_name: ${context.name} event on ${login}/${repoName} analytics_repo: ${repoName} for the analytics_host: ${host}`);
  } catch (error) {
    logger.error(`Error while processing source compilation completed event for the dispatch event object of ${context.name} for ${login}/${repoName} analytics_repo: ${repoName} for the analytics_host: ${host}`, error);
  }
}

module.exports = {
    updateChecksForCompletedLocalCompilation,
}