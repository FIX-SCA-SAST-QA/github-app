const fs = require('fs');
const logger = require('../utils/logging')
const appConfig = require('../app-config');
const { getAutoBuildEvent, getVeracodeConfigFromRepo, yamlToJsonConverter, checkIfIssuesIsEnabled, prepareDispatchEventObject, getDefaultBranch, readVeracodeConfigFile,
  convertStringToArray
} = require('../utils/util');
const { isValidUserCommandsSyntaxForFixForSca, validateFixIdsAgainstVulnListing, createInvalidFixIdsMessage } = require('../utils/fix-for-sca-util');
const annotationObj = require('../utils/annotationValues');
const { addReactionToComment, postComment } = require('../services/github-client');

/**
 * Handle fix-for-sca dispatch events triggered by PR comments
 * Operates independently from regular SCA scan handling
 * @param {Object} context - GitHub webhook context
 * @param {string} host - GitHub host (e.g., github.com)
 * @param {Object} veracodeScanConfig - Veracode scan configuration for SCA scan type
 * @param {Array} veracodeScans - Pre-computed veracode scans from prepareDispatchEventObject
 * @param {string|Array} defaultRunner - Default GitHub runner(s)
 * @param {boolean} debug - Debug flag
 * @param {string} default_organization_repository_name - Default org repo name
 * @returns {Promise<Array>} Array of fix-for-sca dispatch events
 */
async function handleFixForScaComment(context, host, veracodeScanConfig, veracodeScans, defaultRunner, debug, default_organization_repository_name) {
  const owner = context?.payload?.repository?.owner?.login;
  const originalRepo = context?.payload?.repository?.name;
  const commentId = context?.payload?.comment?.id;

  // Only process if fix_for_sca is enabled for this scan type
  if (!veracodeScanConfig?.fix_for_sca?.pull_request?.trigger) {
    return [];
  }

  const dispatchEvents = [];
  for (const veracodeScan of veracodeScans) {
    if (veracodeScan.execute && veracodeScan.workflow_run_id && veracodeScan.artifact_id) {
      // Validate Fix IDs against vulnerability listing
      const validationResult = await validateFixIdsAgainstVulnListing(
        context.octokit,
        owner,
        originalRepo,
        veracodeScan.workflow_run_id,
        veracodeScan.fix_sca_params,
        host
      );

      if (!validationResult.valid) {
        const comment_url = context?.payload?.comment?.html_url;
        const invalidFixIdsMessage = await createInvalidFixIdsMessage(validationResult.invalidFixIds, comment_url);
        await postComment(context.octokit, owner, originalRepo, veracodeScan.issue_number, invalidFixIdsMessage);
        logger.warn(`Fix ID validation failed for ${owner}/${originalRepo}. Invalid Fix IDs: ${validationResult.invalidFixIds.join(', ')} for the analytics_host: ${host}`);
        continue; // Skip this scan, don't add to dispatch events
      }

      // Create fix-for-sca dispatch event
      dispatchEvents.push({
        default_runs_on: defaultRunner,
        debug: debug,
        sha: veracodeScan.sha,
        branch: veracodeScan.branch,
        event_type: 'veracode-fix-for-sca',
        repository: default_organization_repository_name,
        event_trigger: 'veracode-fix-for-sca',
        break_build_on_error: veracodeScanConfig.break_build_on_error,
        break_build_policy_findings: veracodeScanConfig.break_build_policy_findings ?? false,
        issue_number: veracodeScan.issue_number,
        workflow_run_id: veracodeScan.workflow_run_id,
        artifact_id: veracodeScan.artifact_id,
        fix_sca_params: veracodeScan.fix_sca_params
      });
    }
  }

  // Add eyes emoji reaction to indicate workflow is starting
  if (dispatchEvents.length > 0) {
    try {
      await addReactionToComment(context.octokit, owner, originalRepo, commentId, 'eyes');
      logger.info(`Added eyes reaction to comment ${commentId} for fix-for-sca workflow`);
    } catch (error) {
      logger.warn(`Failed to add eyes reaction to comment ${commentId}: ${error.message}`);
    }
  }

  return dispatchEvents;
}

/**
 * Read config from veracode repo
 */
async function getIssueEvents(context, host) {
  const owner = context?.payload?.repository?.owner?.login;
  const originalRepo = context?.payload?.repository?.name;
  const eventName = context?.name;
  const veracodeDefaultBranch = 'main';
  try {
    const octokit = context.octokit;
    const default_organization_repository_name = appConfig().defaultOrganisationRepositoryName;

    let veracodeScanConfigs = await readVeracodeConfigFile(octokit, context, owner, originalRepo, default_organization_repository_name, host);
    let defaultRunner = convertStringToArray(veracodeScanConfigs?.["default"]?.runs_on ?? appConfig().defaultRunner);
    let debug = veracodeScanConfigs?.["debug"] ?? false;

    let dispatchEvents = [];
    const veracodeConfigKeys = Object.keys(veracodeScanConfigs).filter(key => appConfig().scanTypeVeracodeKeys.includes(key));

    // Determine if this is a SCA fix event based on context properties and valid command format
    const isScaFixEvent = context?.name === 'issue_comment' &&
      context?.payload?.issue?.pull_request &&
      isValidUserCommandsSyntaxForFixForSca(context?.payload?.comment?.body ?? '');

    for (const scanType of veracodeConfigKeys) {
      let buildRunsOnRunner = convertStringToArray(veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.runs_on) ?? defaultRunner;
      logger.info(`Validating ${scanType} scan to execute it on ${owner}/${originalRepo}`);
      const scanEventType = scanType.replaceAll(/_/g, '-');
      const veracodeScans = await prepareDispatchEventObject(veracodeScanConfigs[scanType], context, scanType, host);
      if (scanEventType.includes("static") && veracodeScanConfigs[scanType]?.issues?.trigger) {
        const buildInstruction = await getAutoBuildEvent(context, host);
        for await (const veracodeScan of veracodeScans) {
          if (veracodeScan.execute) {

            let commonEventProps = {
              default_runs_on: defaultRunner,
              debug: debug,
              sha: veracodeScan.sha,
              branch: veracodeScan.branch,
              repository: (veracodeScanConfigs[scanType].use_custom_workflow && veracodeScanConfigs[scanType].use_custom_workflow != 'ENTER_WORKFLOW_NAME') ? originalRepo : default_organization_repository_name,
              policy_name: veracodeScanConfigs[scanType]?.policy,
              profile_name: veracodeScanConfigs[scanType]?.profile,
              create_code_scanning_alert: veracodeScanConfigs[scanType].create_code_scanning_alert,
              create_issue: veracodeScanConfigs[scanType].create_issue,
              break_build_policy_findings: veracodeScanConfigs[scanType].break_build_policy_findings,
              break_build_on_error: veracodeScanConfigs[scanType].break_build_on_error,
              filter_mitigated_flaws: veracodeScanConfigs[scanType].filter_mitigated_flaws ?? true,
              build_runs_on: buildRunsOnRunner,
              build_packager_image: veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.packager_image,
              build_predependency_command: veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.predependency_command,
              ruby_version: veracodeScanConfigs?.["actions"]?.["ruby"]?.version,
              bundle_version: veracodeScanConfigs?.["actions"]?.["ruby"]?.bundle
            };

            if (!appConfig().policyNames.includes(veracodeScanConfigs[scanType]?.policy)) {
              commonEventProps.break_build_invalid_policy = veracodeScanConfigs[scanType]?.break_build_invalid_policy;
              commonEventProps.annotationObj = await annotationObj(octokit, owner, veracodeDefaultBranch, host);
            }

            if (veracodeScan.isDefaultBranch && veracodeScanConfigs[scanType].analysis_on_platform) {
              let policysScanEvent = {
                ...commonEventProps,
                event_type: (veracodeScanConfigs[scanType].use_custom_workflow && veracodeScanConfigs[scanType].use_custom_workflow != 'ENTER_WORKFLOW_NAME') ? "veracode-local-compilation-veracode-sast-policy-scan" : "veracode-sast-policy-scan",
                event_trigger: (veracodeScanConfigs[scanType].use_custom_workflow && veracodeScanConfigs[scanType].use_custom_workflow != 'ENTER_WORKFLOW_NAME') ? veracodeScanConfigs[scanType].use_custom_workflow : buildInstruction.repository_dispatch_type['veracode_sast_policy_scan']
              }
              dispatchEvents.push(policysScanEvent);
            } else if (!veracodeScan.isDefaultBranch) {
              let pipelineScanEvent = {
                ...commonEventProps,
                event_type: (veracodeScanConfigs[scanType].use_custom_workflow && veracodeScanConfigs[scanType].use_custom_workflow != 'ENTER_WORKFLOW_NAME') ? "veracode-local-compilation-veracode-sast-pipeline-scan" : "veracode-sast-pipeline-scan",
                event_trigger: (veracodeScanConfigs[scanType].use_custom_workflow && veracodeScanConfigs[scanType].use_custom_workflow != 'ENTER_WORKFLOW_NAME') ? veracodeScanConfigs[scanType].use_custom_workflow : buildInstruction.repository_dispatch_type['veracode_sast_pipeline_scan']
              }
              dispatchEvents.push(pipelineScanEvent)
            }
          } else {
            logger.info(`analytics_event_name: ${eventName} event won't be executed on ${owner}/${originalRepo} analytics_repo: ${originalRepo} for analytics_scan_type: ${scanType} scan for the analytics_host: ${host}`);
          }
        };
      } else if (scanEventType.includes("sca-scan") && isScaFixEvent && veracodeScanConfigs[scanType]?.fix_for_sca?.pull_request?.trigger) {
        // Handle fix-for-sca triggered by PR comments - operates independently
        const fixForScaEvents = await handleFixForScaComment(context, host, veracodeScanConfigs[scanType], veracodeScans, defaultRunner, debug, default_organization_repository_name);
        dispatchEvents.push(...fixForScaEvents);
      } else if (scanEventType.includes("sca-scan") && !isScaFixEvent && veracodeScanConfigs[scanType]?.issues?.trigger) {
        veracodeScans.forEach(veracodeScan => {
          if (veracodeScan.execute) {
            const eventPayload = {
              default_runs_on: defaultRunner,
              debug: debug,
              sha: veracodeScan.sha,
              branch: veracodeScan.branch,
              event_type: scanEventType,
              repository: default_organization_repository_name, // assuming default_organization_repository_name is defined elsewhere
              event_trigger: scanEventType,
              break_build_on_error: veracodeScanConfigs[scanType].break_build_on_error,
              break_build_policy_findings: veracodeScanConfigs[scanType].break_build_policy_findings ?? false,
              build_runs_on: buildRunsOnRunner,
              build_packager_image: veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.packager_image,
              build_predependency_command: veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.predependency_command,
              ruby_version: veracodeScanConfigs?.["actions"]?.["ruby"]?.version,
              bundle_version: veracodeScanConfigs?.["actions"]?.["ruby"]?.bundle,
              sca_fix_enabled: veracodeScanConfigs[scanType]?.fix_for_sca?.pull_request?.trigger
            };

            // Add PR number if this is from a pull request issue
            if (context.payload.issue?.pull_request) {
              eventPayload.pr_number = context.payload.issue.number;
            }

            dispatchEvents.push(eventPayload);
          } else {
            logger.info(`analytics_event_name: ${eventName} event won't be executed on ${owner}/${originalRepo} analytics_repo: ${originalRepo} for analytics_scan_type: ${scanType} scan for the analytics_host: ${host}`);
          }
        });
      } else if (scanEventType.includes("iac-secrets") && veracodeScanConfigs[scanType]?.issues?.trigger) {
        veracodeScans.forEach(veracodeScan => {
          if (veracodeScan.execute) {
            dispatchEvents.push({
              default_runs_on: defaultRunner,
              debug: debug,
              sha: veracodeScan.sha,
              branch: veracodeScan.branch,
              event_type: scanEventType,
              repository: default_organization_repository_name, // assuming default_organization_repository_name is defined elsewhere
              event_trigger: scanEventType,
              break_build_on_error: veracodeScanConfigs[scanType].break_build_on_error,
              break_build_policy_findings: veracodeScanConfigs[scanType].break_build_policy_findings,
              policy_name: veracodeScanConfigs[scanType]?.policy
            })
          } else {
            logger.info(`analytics_event_name: ${eventName} event won't be executed on ${owner}/${originalRepo} analytics_repo: ${originalRepo} for analytics_scan_type: ${scanType} scan for the analytics_host: ${host}`);
          }
        });
      } else if (scanEventType.includes("fix-for-sca") &&
        veracodeScans?.length > 0) {
        veracodeScans.forEach(veracodeScan => {
          if (veracodeScan.execute) {
            dispatchEvents.push({
              default_runs_on: defaultRunner,
              debug: debug,
              sha: veracodeScan.sha,
              branch: veracodeScan.branch,
              event_type: scanEventType,
              repository: default_organization_repository_name, // assuming default_organization_repository_name is defined elsewhere
              event_trigger: scanEventType,
              break_build_on_error: veracodeScanConfigs[scanType].break_build_on_error,
              break_build_policy_findings: veracodeScanConfigs[scanType].break_build_policy_findings,
              issue_number: context?.payload?.issue?.number,
              workflow_run_id: veracodeScan.workflow_run_id,
              artifact_id: veracodeScan.artifact_id,
              fix_sca_params: veracodeScan.fix_sca_params
            })
          } else {
            logger.info(`analytics_event_name: ${eventName} event won't be executed on ${owner}/${originalRepo} analytics_repo: ${originalRepo} for analytics_scan_type: ${scanType} scan for the analytics_host: ${host}`);
          }
        });
      }
    }
    return dispatchEvents;
  }
  catch (error) {
    logger.error(`Error while preparing issues event object of analytics_event_name: ${eventName} for ${owner}/${originalRepo} analytics_repo: ${originalRepo} for the analytics_host: ${host}`, error);
    return [];
  }
}
module.exports = {
  getIssueEvents,
  handleFixForScaComment,
}; 