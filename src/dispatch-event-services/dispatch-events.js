const fs = require('fs');
const crypto = require('crypto');
const logger = require('../utils/logging')
const appConfig = require('../app-config');
const { createDispatchEvent } = require('../services/github-client');
const annotationObj = require('../utils/annotationValues');
const {
  shouldRunScanType, getAutoBuildEvent,
  shouldExecuteSandboxAndPolicyScan, readVeracodeConfigFile, convertStringToArray
}
  = require('../utils/util');
  const { addScanDetails} = require('../services/service');
  const { pr_actions_to_trigger_analysis_branch, Status } = require('../constant');
const { TriggerBy } = require('../entities/scanAudit.entity');
const { storeFixRequest } = require('../services/fixRequestRepository');

/**
 * Read config from veracode repo
 */
async function getDispatchEvents(context, branch, originalSha, host, triggerBy) {
  const owner = context?.payload?.repository?.owner?.login;
  const originalRepo = context?.payload?.repository?.name;
  const eventName = context?.name;
  try {
    const octokit = context.octokit;
    const defaultBranch = context.payload.repository.default_branch;
    const action = context.payload.action ?? 'null';
    const targetBranch = context.payload.pull_request?.base?.ref ?? null;
    const default_organization_repository_name = appConfig().defaultOrganisationRepositoryName;
    const isPRMerged = context.payload.pull_request?.merged ?? false;

    let veracodeScanConfigs = await readVeracodeConfigFile(octokit, context, owner, originalRepo, default_organization_repository_name, host);
    let defaultRunner = convertStringToArray(veracodeScanConfigs?.["default"]?.runs_on ?? appConfig().defaultRunner);
    let debug = veracodeScanConfigs?.["debug"] ?? false;

    let dispatchEvents = [];
    const veracodeConfigKeys = Object.keys(veracodeScanConfigs).filter(key => appConfig().scanTypeVeracodeKeys.includes(key));
    for (const scanType of veracodeConfigKeys) {
      let buildRunsOnRunner = convertStringToArray(veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.runs_on) ?? defaultRunner;
      logger.info(`Validating analytics_scan_type: ${scanType} scan to execute it on ${owner}/${originalRepo} for the analytics_repo: ${originalRepo} for the analytics_host: ${host}`);
      const scanEventType = scanType.replaceAll(/_/g, '-');
      //execute sandbox or policy scan
      const execute_policy_or_sandbox = await shouldExecuteSandboxAndPolicyScan(veracodeScanConfigs[scanType], defaultBranch, targetBranch, scanType, eventName, context.octokit, owner, originalRepo, triggerBy);

      if (execute_policy_or_sandbox) {
        const buildInstruction = await getAutoBuildEvent(context, host);
        let commonEventProps = {
          default_runs_on: defaultRunner,
          debug: debug,
          sha: originalSha,
          branch,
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
          commonEventProps.annotationObj = await annotationObj(octokit, owner, appConfig().defaultBranch, host);
        }
        
        if (pr_actions_to_trigger_analysis_branch.includes(action)) {
          let sandboxScanEvent = { ...commonEventProps, 
            event_type: (veracodeScanConfigs[scanType].use_custom_workflow && veracodeScanConfigs[scanType].use_custom_workflow != 'ENTER_WORKFLOW_NAME') ? "veracode-local-compilation-veracode-sast-sandbox-scan" : "veracode-sast-sandbox-scan",
            event_trigger: (veracodeScanConfigs[scanType].use_custom_workflow && veracodeScanConfigs[scanType].use_custom_workflow != 'ENTER_WORKFLOW_NAME') ? veracodeScanConfigs[scanType].use_custom_workflow : buildInstruction.repository_dispatch_type['veracode_sast_sandbox_scan'] 
          };
          sandboxScanEvent.modules_to_scan = '';
          dispatchEvents.push(sandboxScanEvent);

          let pipelineScanEvent = { ...commonEventProps, 
            event_type: (veracodeScanConfigs[scanType].use_custom_workflow && veracodeScanConfigs[scanType].use_custom_workflow != 'ENTER_WORKFLOW_NAME') ? "veracode-local-compilation-veracode-sast-pipeline-scan" : "veracode-sast-pipeline-scan",
            event_trigger: (veracodeScanConfigs[scanType].use_custom_workflow && veracodeScanConfigs[scanType].use_custom_workflow != 'ENTER_WORKFLOW_NAME') ? veracodeScanConfigs[scanType].use_custom_workflow : buildInstruction.repository_dispatch_type['veracode_sast_pipeline_scan'] 
          };
          dispatchEvents.push(pipelineScanEvent);
        } else if ((isPRMerged && action == 'closed') || (triggerBy === TriggerBy.SCHEDULE)) {

          let policysScanEvent = {
            ...commonEventProps,
            event_type: (veracodeScanConfigs[scanType].use_custom_workflow && veracodeScanConfigs[scanType].use_custom_workflow != 'ENTER_WORKFLOW_NAME') ? "veracode-local-compilation-veracode-sast-policy-scan" : "veracode-sast-policy-scan",
            sha: context.payload.pull_request?.merge_commit_sha || originalSha, //In the case of `TriggerBy.SCHEDULED`, the left condition will be `undefined`, so we will rely on the sha passed in the payload.
            branch: context?.payload?.pull_request?.base?.ref || branch, // In the case of `TriggerBy.SCHEDULED`, the left condition will be `undefined`, so we will rely on the branch passed in the payload.
            event_trigger: (veracodeScanConfigs[scanType].use_custom_workflow && veracodeScanConfigs[scanType].use_custom_workflow != 'ENTER_WORKFLOW_NAME') ? veracodeScanConfigs[scanType].use_custom_workflow : buildInstruction.repository_dispatch_type['veracode_sast_policy_scan'],
            sandbox_scan: {
              execute_remove_sandbox_action: triggerBy === TriggerBy.SCHEDULE ? false : true, // Sandbox execution is not required when the scan is triggered from a scheduled scan.
              branch: context?.payload?.pull_request?.head?.ref
            }
          };
          dispatchEvents.push(policysScanEvent);
        }
      }

      const shouldExecuteScan = shouldRunScanType(eventName, branch, defaultBranch, veracodeScanConfigs[scanType], action, targetBranch);
      if (!shouldExecuteScan) {
        logger.info(`analytics_event_name: ${eventName} event wont be execute on ${owner}/${originalRepo} for the analytics_repo: ${originalRepo} for the analytics_scan_type: ${scanType} scan for the analytics_host: ${host}`);
        continue;
      }

      // for sast scan, if use_custom_workflow: WORKFLOW_NAME is true, dispatch to local compilation workflow
      // otherwise, dispatch to default organization repository with auto build
      // for non sast scan, simply dispatch to default organization repository
      if (scanType.includes('static')) {
        if (veracodeScanConfigs[scanType].use_custom_workflow && veracodeScanConfigs[scanType].use_custom_workflow != 'ENTER_WORKFLOW_NAME' && !execute_policy_or_sandbox) {
          dispatchEvents.push({
            default_runs_on: defaultRunner,
            debug: debug,
            policy_name: veracodeScanConfigs[scanType].policy,
            sha: originalSha,
            event_type: 'veracode-local-compilation-veracode-sast-pipeline-scan',
            repository: originalRepo,
            event_trigger: veracodeScanConfigs[scanType].use_custom_workflow,
            create_code_scanning_alert: veracodeScanConfigs[scanType].create_code_scanning_alert,
            create_issue: veracodeScanConfigs[scanType].create_issue,
            break_build_policy_findings: veracodeScanConfigs[scanType].break_build_policy_findings,
            break_build_on_error: veracodeScanConfigs[scanType].break_build_on_error,
            filter_mitigated_flaws: veracodeScanConfigs[scanType].filter_mitigated_flaws ?? true,
            branch,
            build_runs_on: buildRunsOnRunner,
            build_packager_image: veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.packager_image,
            build_predependency_command: veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.predependency_command,
            ruby_version: veracodeScanConfigs?.["actions"]?.["ruby"]?.version,
            bundle_version: veracodeScanConfigs?.["actions"]?.["ruby"]?.bundle
          });
        } else if (!execute_policy_or_sandbox || triggerBy === TriggerBy.SCHEDULE) { // In the case of `TriggerBy.SCHEDULED`, we dont need to verify for policy scan is already present in dispatch event or not.
          const buildInstruction = await getAutoBuildEvent(context, host);
          const event_trigger = buildInstruction.repository_dispatch_type['veracode_sast_pipeline_scan'];
          if (event_trigger === 'veracode-not-supported') {
            logger.info(`build file not present in the root level of ${owner}/${originalRepo} repository`);
            dispatchEvents.push({
                default_runs_on: defaultRunner,
                debug: debug,
                sha: originalSha,
                event_type: "veracode-not-supported",
                repository: (veracodeScanConfigs[scanType].use_custom_workflow && (veracodeScanConfigs[scanType].use_custom_workflow == 'default' || veracodeScanConfigs[scanType].use_custom_workflow != 'WORKFLOW_NAME')) ? originalRepo : default_organization_repository_name,
                event_trigger: event_trigger,
             });
          } else {
          let pipelineScanEvent = {
            default_runs_on: defaultRunner,
            debug: debug,
            sha: originalSha,
            event_type: "veracode-sast-pipeline-scan",
            repository: default_organization_repository_name,
            event_trigger: event_trigger,
            policy_name: veracodeScanConfigs[scanType]?.policy,
            create_code_scanning_alert: veracodeScanConfigs[scanType].create_code_scanning_alert,
            create_issue: veracodeScanConfigs[scanType].create_issue,
            break_build_policy_findings: veracodeScanConfigs[scanType].break_build_policy_findings,
            break_build_on_error: veracodeScanConfigs[scanType].break_build_on_error,
            filter_mitigated_flaws: veracodeScanConfigs[scanType].filter_mitigated_flaws ?? true,
            branch,
            build_runs_on: buildRunsOnRunner,
            build_packager_image: veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.packager_image,
            build_predependency_command: veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.predependency_command,
            ruby_version: veracodeScanConfigs?.["actions"]?.["ruby"]?.version,
            bundle_version: veracodeScanConfigs?.["actions"]?.["ruby"]?.bundle,
            profile_name: veracodeScanConfigs[scanType]?.profile,
          }
          if(!appConfig().policyNames.includes(veracodeScanConfigs[scanType]?.policy)){
            pipelineScanEvent.break_build_invalid_policy = veracodeScanConfigs[scanType]?.break_build_invalid_policy;
            pipelineScanEvent.annotationObj = await annotationObj(octokit, owner, appConfig().defaultBranch, host);
          }
          dispatchEvents.push(pipelineScanEvent);
         }
        }
      } else if (scanEventType.includes('sca-scan')) {
        const buildInstruction = await getAutoBuildEvent(context, host);
        if (buildInstruction.veracode_sca_scan === 'true' || appConfig().sca_supported_languages.includes(context.payload.repository.language)) {
          const scaScanEvent = {
            default_runs_on: defaultRunner,
            debug: debug,
            sha: originalSha,
            event_type: scanEventType,
            repository: default_organization_repository_name,
            event_trigger: scanEventType,
            break_build_on_error: veracodeScanConfigs[scanType].break_build_on_error,
            break_build_policy_findings: veracodeScanConfigs[scanType].break_build_policy_findings ?? false,
            sca_fix_enabled: veracodeScanConfigs[scanType].fix_for_sca?.pull_request?.trigger ?? false,
            ...(context.payload.pull_request?.number) && {pr_number: context.payload.pull_request.number},
            branch,
            build_runs_on: buildRunsOnRunner,
            build_packager_image: veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.packager_image,
            build_predependency_command: veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.predependency_command
          };

          dispatchEvents.push(scaScanEvent);
        }
      } else {
        dispatchEvents.push({
          default_runs_on: defaultRunner,
          debug: debug,
          policy_name: veracodeScanConfigs[scanType].policy,
          sha: originalSha,
          event_type: scanEventType,
          repository: default_organization_repository_name,
          event_trigger: scanEventType,
          break_build_on_error: veracodeScanConfigs[scanType].break_build_on_error,
          break_build_policy_findings: veracodeScanConfigs[scanType].break_build_policy_findings,
          branch,
          build_runs_on: buildRunsOnRunner,
          build_packager_image: veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.packager_image,
          build_predependency_command: veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.predependency_command,
          ruby_version: veracodeScanConfigs?.["actions"]?.["ruby"]?.version,
          bundle_version: veracodeScanConfigs?.["actions"]?.["ruby"]?.bundle
        });
      }
    }
    return dispatchEvents;
  } catch (error) {
    logger.error(`Error while preparing dispatch event object of analytics_event_name: ${eventName} for ${owner}/${originalRepo} for the analytics_repo: ${originalRepo} for the analytics_host: ${host}`, error);
  }
}

/**
 * Store the fix request for a fix-for-sca dispatch and return its correlation_id.
 * Returns null when the insert fails, so the run falls back to polling.
 */
async function storeFixRequestForDispatch(context, event, host) {
  const correlationId = crypto.randomUUID();
  try {
    await storeFixRequest({
      correlation_id: correlationId,
      installation_id: context.payload.installation.id,
      repository: context.payload.repository.full_name,
      ref_name: event.branch,
      issue_number: event.issue_number,
      api_url: host === appConfig().github_hostName ? 'https://api.github.com' : `https://${host}/api/v3`,
      host
    });
    return correlationId;
  } catch (error) {
    logger.error(`[FIX_FOR_SCA_STORE_ERROR] Failed to store fix request for issue=${event.issue_number}: ${error.message}`);
    return null;
  }
}

const triggerDispatchEvent = async function (event, dispatchEventData, host) {
  let context;
  let correlationId = null;
  try {
    context = dispatchEventData.context;
    dispatchEventData.payload.sha = event.sha;
    if(
      (event.event_type == "veracode-sast-pipeline-scan" ) || (event.event_type == "veracode-sast-policy-scan" ) || (event.event_type == "veracode-sast-sandbox-scan") || (event.event_type == "veracode-remove-sandbox")
      || (event.event_type == "veracode-local-compilation-veracode-sast-pipeline-scan" ) || (event.event_type == "veracode-local-compilation-veracode-sast-policy-scan" ) || (event.event_type == "veracode-local-compilation-veracode-sast-sandbox-scan")
      ) {
      if(event?.policy_name) dispatchEventData.payload.policy_name = event.policy_name;
      if(event?.break_build_invalid_policy != undefined) dispatchEventData.payload.break_build_invalid_policy = event.break_build_invalid_policy;
      if(event?.annotationObj) dispatchEventData.payload.annotationObj = event.annotationObj;
      if(event?.branch) dispatchEventData.payload.repository.branch = event.branch;
      if(event?.artifact_file) dispatchEventData.payload.repository.artifact_file = event.artifact_file;
    }
    if (event.event_type == "veracode-fix-for-sca") {
      if(event?.issue_number) dispatchEventData.payload.issue_number = event.issue_number;
      if(event?.workflow_run_id) dispatchEventData.payload.workflow_run_id = event.workflow_run_id;
      if(event?.artifact_id) dispatchEventData.payload.artifact_id = event.artifact_id;
      if(event?.fix_sca_params) dispatchEventData.payload.fix_sca_params = event.fix_sca_params;

      delete dispatchEventData.payload.policy_name; // Not used by fix-for-sca
      delete dispatchEventData.payload.pr_number; // Not used by fix-for-sca
      correlationId = await storeFixRequestForDispatch(context, event, host);
    }
    if (event.event_type == 'veracode-iac-secrets-scan' && event?.policy_name) dispatchEventData.payload.policy_name = event.policy_name;
    const client_payload = {
        ...dispatchEventData.payload,
        event_type: event.event_type,
        ...(event.pr_number && event.event_type != "veracode-fix-for-sca" && { pr_number: event.pr_number}),
        ...(dispatchEventData.webhookTraceId && { webhook_trace_id: dispatchEventData.webhookTraceId }),
        user_config : {
          // Nested: client_payload allows only 10 top-level properties
          ...(correlationId && { correlation_id: correlationId }),
          default_runs_on: event.default_runs_on ?? convertStringToArray(appConfig().defaultRunner),
          debug: event.debug ?? false,
          create_issue: event.create_issue ?? false,
          create_code_scanning_alert: event.create_code_scanning_alert ?? false,
          ref: event.branch ? `refs/heads/${event.branch}` : `refs/heads/${dispatchEventData.payload.repository.branch}`,
          profile_name: (event.profile_name && event.profile_name != 'ENTER_PROFILE_NAME') ? event.profile_name : dispatchEventData.profile_name,
          break_build_policy_findings: event.break_build_policy_findings ?? true,
          filter_mitigated_flaws: event.filter_mitigated_flaws ?? true,
          break_build_on_error: event.break_build_on_error ?? false,
          sandbox_scan: event.sandbox_scan ?? { execute_remove_sandbox_action: false, branch: dispatchEventData.payload.repository.branch },
          issue_trigger_flow: (context.name == 'issues' || context.name == 'issue_comment'),
          build_runs_on: event.build_runs_on || convertStringToArray(appConfig().build_runs_on),
          build_packager_image: event.build_packager_image || appConfig().build_packager_image,
          build_predependency_command: event.build_predependency_command ?? '',
          ruby_version: event.ruby_version || appConfig().ruby_version,
          bundle_version: event.bundle_version || appConfig().bundle_version,
          sca_fix_enabled: event.sca_fix_enabled ?? false
        },
        workflow_name: dispatchEventData?.payload?.workflow_name || dispatchEventData?.payload?.repository?.name
    }
    const dispatchResponse = await createDispatchEvent(context.octokit, context.payload.repository.owner.login, event.repository, event.event_trigger, client_payload);
    //Scan data pushing to DB
    if (appConfig().enableLiteAnalytics) {
      addScanDetails({
          ...client_payload,
          workflow_dispatch_time: new Date().toISOString(),
          workflow_status: Status.InProgress,
          host
        });
    }
  }
  catch (error) {
    logger.error(`Error while triggering the dispatch event for the analytics_host: ${host} host on ${context.payload.repository.owner.login}/${event.repository} analytics_repo: ${event.repository}`, error);
    return;
  }
}

module.exports = {
  getDispatchEvents,
  triggerDispatchEvent
}; 