const { updateChecksForCompletedPipelineScan } = require('../services/completed-pipeline-scan');
const { updateChecksForCompletedPolicyScan } = require('../services/completed-policy-scan');
const { updateChecksForCompletedSCAScan } = require('../services/completed-sca-scan');
const { updateChecksForCompletedIACScan } = require('../services/completed-iac-scan');
const { updateChecksForVeracodeNotSupported } = require('../services/veracode-not-supported');
const { updateChecksForCompletedLocalCompilation } = require('../services/completed-local-compilation');
const logger = require('../utils/logging');
const { getChecksStatus, readVeracodeConfigFile } = require('../utils/util')
const fs = require("fs-extra");
const AdmZip = require("adm-zip");
const { artifact_folder } = require('../constant');
const { listWorkflowRunArtifacts, downloadArtifact, postComment } = require('../services/github-client');
const { findCorrelationIdByHash, claimFixRequest } = require('../services/fixRequestRepository');
const { generateNoFixesCommentBody } = require('../utils/fix-for-sca-util');
const appConfig = require('../app-config');
const { addScanDetails, updateScanAuditAndScheduledScanStatus } = require('../services/service');
const crypto = require('crypto');

async function completedRun(context, headers) {
  const host = headers["x-github-enterprise-host"] || appConfig().github_hostName;
  const workflow_reopo_owner = context.payload.repository.owner.login;
  const workflow_repo_name = context.payload.repository.name;
  const workflow_repo_run_id = context.payload.workflow_run.id;
  const workflow_status = context.payload.workflow_run.status;
  const workflow_conclusion = context.payload.workflow_run.conclusion;

  logger.info(`Workflow has been completed with status:${workflow_status}, conclusion:${workflow_conclusion} of workflow run id ${workflow_repo_run_id} on ${workflow_reopo_owner}/${workflow_repo_name} analytics_repo: ${workflow_repo_name} for the analytics_host: ${host}`);
  if (!workflow_repo_run_id) {
    logger.info(`Workflow run id ${workflow_repo_run_id} not found for ${workflow_reopo_owner}/${workflow_repo_name} analytics_repo: ${workflow_repo_name} for the analytics_host: ${host}`);
    return;
  }

  try {
    let artifactRequest = await listWorkflowRunArtifacts(context.octokit, workflow_reopo_owner, workflow_repo_name, workflow_repo_run_id);
    let retry = 20;
    while (artifactRequest && artifactRequest.data.total_count === 0 && retry > 0) {
      retry--;
      await sleep(1000);
      logger.info(`Workflow artifacts not found for ${workflow_reopo_owner}/${workflow_repo_name}, retrying... Remaining retries: ${retry} for the analytics_host: ${host}`);
      artifactRequest = await listWorkflowRunArtifacts(context.octokit, workflow_reopo_owner, workflow_repo_name, workflow_repo_run_id);
      logger.info(`Workflow artifacts not found for ${workflow_reopo_owner}/${workflow_repo_name}, retry response - ${JSON.stringify(artifactRequest)}`);
    }
  
    if (retry === 0 && artifactRequest.data.total_count === 0) {
      logger.warn(`No workflow artifacts found for run id ${workflow_repo_run_id} for ${workflow_reopo_owner}/${workflow_repo_name} analytics_repo: ${workflow_repo_name} for the analytics_host: ${host}`);
      return;
    }

    const artifacts = artifactRequest.data;
    const workflowRunName = context.payload.workflow_run?.name;

    await processWorkflowMetadata(artifacts, context, workflow_reopo_owner, workflow_repo_name, workflow_repo_run_id, workflow_status, workflow_conclusion, host);

    await processScaVulnListingArtifacts(artifacts, context, workflow_reopo_owner, workflow_repo_name, host);

    // Handle Fix for SCA workflow complete event (polling mode).
    // Runs for every conclusion: a failed run still uploads the status artifact.
    if (workflowRunName?.startsWith('Veracode Fix for SCA')) {
      try {
        const posted = await processFixForScaWorkflowCompleteEvent(context, artifacts, workflow_reopo_owner, workflow_repo_name);
        logger.info(`[POLLING_MODE_COMPLETED] workflow=${workflow_repo_run_id} processing succeeded`);

        if (posted?.repository && posted?.issueNumber) {
          await claimPostedFixRequest(context, artifacts, workflow_reopo_owner, workflow_repo_name, posted);
        }
      } catch (error) {
        logger.error(`[POLLING_MODE_ERROR] workflow=${workflow_repo_run_id}, error=${error.message}`);
      }
      return;
    }

  } catch (error) {
    logger.error(`Error while fetching and configuring artifact details of ${workflow_repo_run_id} for ${workflow_reopo_owner}/${workflow_repo_name} analytics_repo: ${workflow_repo_name} for the analytics_host: ${host}, Error - ${error}`);
    return;
  }
}

/**
 * Claims the fix request a polling-mode run belongs to, identified by the hashed
 * correlation_id the action uploads. Runs from older action releases upload no hash and
 * are left to expire via TTL.
 */
async function claimPostedFixRequest(context, artifacts, workflow_repo_owner, workflow_repo_name, posted) {
  let correlationHash;
  try {
    correlationHash = await getArtifactFileContent(context, artifacts, "fix-for-sca-artifacts", "sca-fix-correlation-hash", workflow_repo_owner, workflow_repo_name);
  } catch (error) {
    logger.info(`[FIX_REQUEST_NO_HASH] repo=${posted.repository}, pr=#${posted.issueNumber}`);
    return;
  }
  const correlationId = await findCorrelationIdByHash(posted.repository, posted.issueNumber, correlationHash?.trim());
  if (correlationId) {
    await claimFixRequest(correlationId);
  }
}

/**
 * Returns the PR a polling-mode result was posted to, or undefined if nothing was posted.
 */
async function processFixForScaWorkflowCompleteEvent(context, artifacts, workflow_repo_owner, workflow_repo_name) {
  // Find the pr-comment-json artifact
  const commentArtifact = artifacts.artifacts.find(a => a.name === "veracode-cli-pr-comment-json");
  if (!commentArtifact) {
    // no PR generated scenario (polling mode)
    return await processNoPrGenerated(context, artifacts, workflow_repo_owner, workflow_repo_name);
  }
  // PR generated scenario (polling mode)
  return await processFixForScaCommentPostArtifacts(artifacts, context, workflow_repo_owner, workflow_repo_name);
}

async function processNoPrGenerated(context, artifacts, workflow_repo_owner, workflow_repo_name) {

  // Read the sca-fix-status file from the artifacts zip file to determine next action based on the status
  const scaFixStatusFile = await getArtifactFileContent(context, artifacts, "fix-for-sca-artifacts", "sca-fix-status", workflow_repo_owner, workflow_repo_name);

  switch (scaFixStatusFile) {
    case "NO_CHANGES_DETECTED":
      logger.info('NO_CHANGES_DETECTED case');

      let scaFixReportMd = '';
      try {
        // Create a comment with a message indicating that no PR was generated
        scaFixReportMd = await getArtifactFileContent(context, artifacts, "fix-for-sca-artifacts", "sca-fix-report.md", workflow_repo_owner, workflow_repo_name);
      } catch (error) {
        logger.error("Failed to read sca-fix-report.md file.");
      }

      const workflow_html_url = context.payload.workflow_run?.html_url;
      const commentBody = generateNoFixesCommentBody(scaFixReportMd, workflow_html_url);

      // Get the workflow metadata for required data to post the comment to the source PR
      const workflowMetadata = await getArtifactFileContent(context, artifacts, "workflow-metadata", "workflow-metadata.json", workflow_repo_owner, workflow_repo_name);
      const run = JSON.parse(workflowMetadata);
      if (!run) return;
      const issueNumber = parseInt(run.pull_request.num, 10);
      const issueRepo = run.repository_name;

      // Post comment to the source PR
      await postComment(context.octokit, workflow_repo_owner, issueRepo, issueNumber, commentBody);

      return {
        repository: `${run.repository_owner ?? workflow_repo_owner}/${issueRepo}`,
        issueNumber
      };
  }
}

async function getArtifactFileContent(context, artifacts, artifactName, artifactFileName, workflow_repo_owner, workflow_repo_name) {
  const artifact = artifacts.artifacts.find(a => a.name === artifactName);
  if (!artifact) {
    logger.info(`Artifact ${artifactName} not found for ${workflow_repo_owner}/${workflow_repo_name}`);
    return;
  }
  try {
    // Get the metadata.json archive file into a tmp directory.
    const timestamp = new Date().toISOString();
    const artifactName = `${workflow_repo_owner}-${workflow_repo_name}-${timestamp}`;
    const destination = `${artifact_folder}/${artifactName}`;

    // Make the tmp directory if it does not exist
    if (!fs.existsSync(destination)) {
      fs.mkdirSync(destination, { recursive: true });
    }

    const fileName = `${artifact_folder}/${artifactName}.zip`;
    const reportData = await downloadArtifact(context.octokit, workflow_repo_owner, workflow_repo_name, artifact.id, 'zip');
    fs.writeFileSync(fileName, Buffer.from(reportData.data));
    const zipFile = new AdmZip(fileName);
    zipFile.extractAllTo(`${destination}`, /*overwrite*/true);
    const fileContent = fs.readFileSync(`${destination}/${artifactFileName}`, 'utf8');
    return fileContent;
  } catch (error) {
    logger.error(`Error reading artifact for ${workflow_repo_owner}/${workflow_repo_name}: ${error}`);
    // Clean up on error
    if (fs.existsSync(destination)) {
      await fs.promises.rm(destination, { recursive: true, force: true });
    }
    throw error;
  }
}

// look for the artifact containing the metadata.json file and process it.
async function processWorkflowMetadata(artifacts, context, workflow_reopo_owner, workflow_repo_name, workflow_repo_run_id, workflow_status, workflow_conclusion, host) {
  const artifact = artifacts.artifacts.find(a => a.name === "workflow-metadata");
  if (!artifact) {
    logger.info(`Workflow metadata artifact not found for ${workflow_reopo_owner}/${workflow_repo_name} for the analytics_host: ${host}`);
    return;
  }

  try {
    // Get the metadata.json archive file into a tmp directory.
    const timestamp = new Date().toISOString();
    const artifactName = `${context.payload.repository.owner.login}-${context.payload.repository.name}-${timestamp}`;
    const artifactFilename = `${artifact_folder}/${artifactName}.zip`;
    const destination = `${artifact_folder}/${artifactName}`;

    // Make the tmp directory if it does not exist.
    if (!fs.existsSync(destination)) {
      fs.mkdirSync(destination, { recursive: true });
    }

    // Get the archive and extract it.
    const artifactData = await downloadArtifact(context.octokit, workflow_reopo_owner, workflow_repo_name, artifact.id, 'zip');
    fs.writeFileSync(artifactFilename, Buffer.from(artifactData.data));
    const zip = new AdmZip(artifactFilename);
    zip.extractAllTo(`${destination}`, /*overwrite*/true);

    // Read and parse the metadata file.
    const metadata = fs.readFileSync(
      `${destination}/workflow-metadata.json`,
      'utf8'
    );
    const run = JSON.parse(metadata);

  // We should now have the necessary checks run information!
  if (!run) return;

  //Update the DB record
  logger.info(`Workflow completed event, initiating to persist the scan data to DB for ${workflow_reopo_owner}/${workflow_repo_name} event ${run?.check_run_type} sha ${run?.sha}`);
  if (appConfig().enableLiteAnalytics) {
    await addScanDetails({
      event_type: run?.check_run_type,
      repository: {
        owner: workflow_reopo_owner,
        name: run.repository_name
      },
      check_run_id:run?.check_run_id,
      workflow_repo_run_id: workflow_repo_run_id,
      workflow_completed_time: new Date().toISOString(),
      workflow_status:workflow_conclusion,
      sha: run.sha,
      host
    });
  }

  try {
    await updateScanAuditAndScheduledScanStatus({ sha: run.sha, workflow_repo_run_id, check_run_id: run?.check_run_id, workflow_conclusion, workflow_status, workflow_completed_time: new Date() }, run?.check_run_type);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const errorStack = error instanceof Error ? error.stack : undefined;

    logger.debug(
      `Error in scheduled scan status update in workflow event. Params: ${JSON.stringify({
        error: errorMessage,
      })}`,
      errorStack
    );
  }

  if (run.check_run_type.substring(0, 26) === 'veracode-local-compilation')
    updateChecksForCompletedLocalCompilation(run, context, artifacts, host);
  else if (run.check_run_type === 'veracode-sast-policy-scan' || run.check_run_type === 'veracode-sast-pipeline-scan') {
    const checkRunStatus = await getChecksStatus(context.octokit, workflow_reopo_owner, run.repository_name, run.check_run_id)
    logger.info(`[${workflow_reopo_owner}/${run.repository_name}] Check run status: ${checkRunStatus} for ${run.check_run_type}`);
    if (['queued', 'in_progress', 'pending'].includes(checkRunStatus)) {
      logger.info(`[${workflow_reopo_owner}/${run.repository_name}] Processing ${run.check_run_type} with status ${checkRunStatus}`);
      if ((run.check_run_type === 'veracode-sast-policy-scan')) {
        updateChecksForCompletedPolicyScan(run, context, artifacts, host);
      }
      else if (run.check_run_type === 'veracode-sast-pipeline-scan') {
        updateChecksForCompletedPipelineScan(run, context, artifacts, host);
      }
    } else {
      logger.info(`[${workflow_reopo_owner}/${run.repository_name}] Skipping ${run.check_run_type} update - check run status is ${checkRunStatus}, not in [queued, in_progress, pending]`);
    }
  } else if (run.check_run_type === 'veracode-sca-scan') {
    logger.info(`[${workflow_reopo_owner}/${run.repository_name}] Processing veracode-sca-scan, check_run_id: ${run.check_run_id}`);
    updateChecksForCompletedSCAScan(run, context, artifacts, host);
  }
  else if (run.check_run_type === 'veracode-iac-secrets-scan') {
    logger.info(`[${workflow_reopo_owner}/${run.repository_name}] Processing veracode-iac-secrets-scan, check_run_id: ${run.check_run_id}`);
    updateChecksForCompletedIACScan(run, context, artifacts, host);
  }
  else if (run.check_run_type === 'veracode-not-supported')
    updateChecksForVeracodeNotSupported(run, context, artifacts, host);
  else if (run.check_run_type === "veracode-remove-sandbox")
    logger.info(`${run.check_run_type} scan completed with status ${workflow_status} and conclusion ${workflow_conclusion} for ${workflow_reopo_owner}/${workflow_repo_name} the analytics_host: ${host}`);
  else
    logger.info(`Invalid or not supported ${run.check_run_type} for ${workflow_reopo_owner}/${workflow_repo_name} the analytics_host: ${host}`);

    // Remove the tmp files from the file system.
    await fs.promises.rm(destination, { recursive: true, force: true });
    await fs.promises.rm(artifactFilename, { force: true });
  } catch (error) {
    logger.error(`Failed to process workflow metadata for ${workflow_reopo_owner}/${workflow_repo_name}: ${error.message}`);
    // Clean up on error
    try {
      const timestamp = new Date().toISOString();
      const artifactName = `${context.payload.repository.owner.login}-${context.payload.repository.name}-${timestamp}`;
      const artifactFilename = `${artifact_folder}/${artifactName}.zip`;
      const destination = `${artifact_folder}/${artifactName}`;
      await fs.promises.rm(destination, { recursive: true, force: true });
      await fs.promises.rm(artifactFilename, { force: true });
    } catch (cleanupErr) {
      logger.warn(`Cleanup failed after metadata processing error: ${cleanupErr.message}`);
    }
  }
}

async function processScaVulnListingArtifacts(artifacts, context, workflow_reopo_owner, workflow_repo_name, host) {
  
  // Check if workflow_run event conditions are met for SCA Fix processing
  const workflowRunAction = context.payload.action;
  const workflowRunName = context.payload.workflow_run?.name;
  const workflowRunStatus = context.payload.workflow_run?.status;
  const workflowRunConclusion = context.payload.workflow_run?.conclusion;
  const hasPullRequests = context.payload.repository?.has_pull_requests;

  const shouldProcessScaFix =
    workflowRunAction === "completed" &&
    workflowRunName?.startsWith('Software Composition Analysis -') &&
    workflowRunStatus === "completed" &&
    workflowRunConclusion === "success" &&
    hasPullRequests === true;

  if (!shouldProcessScaFix) {
    logger.info(`Workflow run conditions not met for SCA Fix processing. Workflow: ${workflowRunName}, Action: ${workflowRunAction}, Status: ${workflowRunStatus}, Conclusion: ${workflowRunConclusion}, Has PRs: ${hasPullRequests} for the analytics_host: ${host}`);
    return;
  }
  
  // Check if SCA Fix for vulnerabilities is enabled in veracode.yml
  const defaultOrgRepoName = appConfig().defaultOrganisationRepositoryName;
  const veracodeScanConfigs = await readVeracodeConfigFile(
    context.octokit,
    context,
    workflow_reopo_owner,
    workflow_repo_name,
    defaultOrgRepoName,
    host
  );
  if (veracodeScanConfigs['veracode_sca_scan']?.fix_for_sca?.pull_request?.trigger == false) {
    logger.info(`SCA Fix for vulnerabilities is disabled in veracode.yml for ${workflow_reopo_owner}/${workflow_repo_name}, skipping vuln listing processing for the analytics_host: ${host}`);
    return;
  }
  
  logger.info(`SCA Fix for vulnerabilities is enabled for ${workflow_reopo_owner}/${workflow_repo_name}, processing vuln listing artifacts for the analytics_host: ${host}`);

  // Find the two specific artifacts
  const metadataArtifact = artifacts.artifacts.find(a => a.name === "workflow-metadata");
  const jsonArtifact = artifacts.artifacts.find(a => a.name === "sca-vuln-listing-json");

  if (!metadataArtifact || !jsonArtifact) {
    logger.info(`Necessary SCA vuln listing artifacts not found for ${workflow_reopo_owner}/${workflow_repo_name} for the analytics_host: ${host}. Metadata: ${!!metadataArtifact}, JSON: ${!!jsonArtifact}`);
    return null;
  }

  const timestamp = new Date().toISOString();
  const artifactName = `${workflow_reopo_owner}-${workflow_repo_name}-${timestamp}`;
  const destination = `${artifact_folder}/${artifactName}`;

  // Make the tmp directory if it does not exist
  if (!fs.existsSync(destination)) {
    fs.mkdirSync(destination, { recursive: true });
  }

  try {
    // Download and extract metadata artifact
    const metadataFilename = `${artifact_folder}/${artifactName}-workflow-metadata.zip`;
    const metadataData = await downloadArtifact(context.octokit, workflow_reopo_owner, workflow_repo_name, metadataArtifact.id, 'zip');
    fs.writeFileSync(metadataFilename, Buffer.from(metadataData.data));
    const metadataZip = new AdmZip(metadataFilename);
    metadataZip.extractAllTo(`${destination}`, /*overwrite*/true);

    // Download and extract JSON artifact
    const jsonFilename = `${artifact_folder}/${artifactName}-sca-vuln-listing-json.zip`;
    const jsonData = await downloadArtifact(context.octokit, workflow_reopo_owner, workflow_repo_name, jsonArtifact.id, 'zip');
    fs.writeFileSync(jsonFilename, Buffer.from(jsonData.data));
    const jsonZip = new AdmZip(jsonFilename);
    jsonZip.extractAllTo(`${destination}`, /*overwrite*/true);

    // Read and parse the files
    const metadata = fs.readFileSync(`${destination}/workflow-metadata.json`, 'utf8');
    const vulnListingContent = fs.readFileSync(`${destination}/veracode-cli.vuln.listing.json`, 'utf8');

    const metadataJson = JSON.parse(metadata);
    const vulnListingJson = JSON.parse(vulnListingContent);

    // Extract PR information from metadata
    const targetOwner = metadataJson.repository_owner;
    const targetRepo = metadataJson.repository_name;
    const prNumber = parseInt(metadataJson.pull_request.num, 10);

    // Transform vulnerability listing to human-readable markdown
    const workflow_html_url = context.payload.workflow_run?.html_url;
    let commentBody = formatVulnerabilityListing(vulnListingJson, workflow_html_url);

    // add hashed installation id to the comment body
    const installation_id = context.payload.installation?.id;
    const hashedInstallationId = crypto.createHash('sha256').update(String(installation_id)).digest('hex');
    commentBody += `\n\n<!-- hash: ${hashedInstallationId} -->`;

    // add signature to the comment body
    const privateKey = appConfig().signaturePrivateKey;
    const decodedPrivateKey = Buffer.from(privateKey, 'base64').toString();
    const signature = createSignatureFromComment(commentBody, decodedPrivateKey);
    commentBody = `${commentBody}\n\n<!-- Signature: ${signature} -->`;

    await postComment(context.octokit, targetOwner, targetRepo, prNumber, commentBody);

    logger.info(`Successfully posted SCA vuln listing comment to PR #${prNumber} in ${targetOwner}/${targetRepo} for the analytics_host: ${host}`);

    // Clean up temporary files
    await fs.promises.rm(destination, { recursive: true, force: true });
    await fs.promises.rm(metadataFilename, { force: true });
    await fs.promises.rm(jsonFilename, { force: true });
  } catch (error) {
    logger.error(`Error processing SCA vuln listing artifacts for ${workflow_reopo_owner}/${workflow_repo_name} for the analytics_host: ${host}: ${error}`);
    // Clean up on error
    if (fs.existsSync(destination)) {
      await fs.promises.rm(destination, { recursive: true, force: true });
    }
    throw error;
  }
}

async function processFixForScaCommentPostArtifacts(artifacts, context, workflow_reopo_owner, workflow_repo_name, host) {
  
  const workflowRunName = context.payload.workflow_run?.name;
  if (!workflowRunName?.startsWith('Veracode Fix for SCA')) {
    logger.debug(`Not a Fix-for-sca workflow. Skip processing it as so.`)
    return;
  } 

  // Find the pr-comment-json artifact
  const commentArtifact = artifacts.artifacts.find(a => a.name === "veracode-cli-pr-comment-json");

  if (!commentArtifact) {
    logger.info(`Fix for SCA PR comment artifact not found for ${workflow_reopo_owner}/${workflow_repo_name} for the analytics_host: ${host}. Skipping to post pr comment for Fix for SCA`);
    return;
  }

  const timestamp = new Date().toISOString();
  const artifactName = `${workflow_reopo_owner}-${workflow_repo_name}-${timestamp}`;
  const destination = `${artifact_folder}/${artifactName}`;

  // Make the tmp directory if it does not exist
  if (!fs.existsSync(destination)) {
    fs.mkdirSync(destination, { recursive: true });
  }

  try {
    // Download and extract comment artifact
    const commentFilename = `${artifact_folder}/${artifactName}-pr-comment-json.zip`;
    const commentData = await downloadArtifact(context.octokit, workflow_reopo_owner, workflow_repo_name, commentArtifact.id, 'zip');
    fs.writeFileSync(commentFilename, Buffer.from(commentData.data));
    const commentZip = new AdmZip(commentFilename);

    // Extract files without leading directory structure
    const zipEntries = commentZip.getEntries();
    zipEntries.forEach(entry => {
      if (!entry.isDirectory) {
        const fileName = entry.entryName.split('/').pop(); // Get just the filename
        const content = entry.getData();
        fs.writeFileSync(`${destination}/${fileName}`, content);
      }
    });

    // Read and parse the comment JSON file
    const commentContent = fs.readFileSync(`${destination}/veracode-cli.pr-comment.json`, 'utf8');
    const commentJson = JSON.parse(commentContent);

    // Extract PR information from the artifact
    const targetOwner = commentJson.repository_owner;
    const targetRepo = commentJson.repository_name;
    const issueNumber = parseInt(commentJson.issue_number, 10);
    const commentBody = commentJson.body;

    // Post the comment to the PR
    await postComment(context.octokit, targetOwner, targetRepo, issueNumber, commentBody);

    logger.info(`Successfully posted Fix for SCA comment to issue #${issueNumber} in ${targetOwner}/${targetRepo} for the analytics_host: ${host}`);

    // Clean up temporary files
    await fs.promises.rm(destination, { recursive: true, force: true });
    await fs.promises.rm(commentFilename, { force: true });

    return { repository: `${targetOwner}/${targetRepo}`, issueNumber };
  } catch (error) {
    logger.error(`Error processing Fix for SCA PR comment artifact for ${workflow_reopo_owner}/${workflow_repo_name} for the analytics_host: ${host}: ${error}`);
    // Clean up on error
    if (fs.existsSync(destination)) {
      await fs.promises.rm(destination, { recursive: true, force: true });
    }
    throw error;
  }
}

function formatVulnerabilityListing(vulnListingJson, workflow_html_url) {
  if (!vulnListingJson || vulnListingJson.length === 0) {
    return `## 🔒 Veracode SCA Vulnerability List\n\n✅ **No vulnerabilities found!**\n\n---\n\n`;
  }

  // Calculate summary statistics
  const totalLibraries = vulnListingJson.length;
  let totalCVEs = 0;
  let criticalCount = 0;
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;

  // Severity order for sorting
  const severityOrder = { 'Critical': 0, 'High': 1, 'Medium': 2, 'Low': 3 };
  const severityEmojis = { 'Critical': '🔴', 'High': '🟠', 'Medium': '🟡', 'Low': '🟢' };

  // Count CVEs by severity
  vulnListingJson.forEach(lib => {
    lib.cves.forEach(cve => {
      totalCVEs++;
      const severity = cve.severity || 'Low';
      if (severity === 'Critical') criticalCount++;
      else if (severity === 'High') highCount++;
      else if (severity === 'Medium') mediumCount++;
      else lowCount++;
    });
  });

  // Sort libraries by highest severity first, then alphabetically
  const sortedLibraries = vulnListingJson.slice().sort((a, b) => {
    const aMaxSeverity = Math.min(...a.cves.map(cve => severityOrder[cve.severity] ?? 3));
    const bMaxSeverity = Math.min(...b.cves.map(cve => severityOrder[cve.severity] ?? 3));

    if (aMaxSeverity !== bMaxSeverity) {
      return aMaxSeverity - bMaxSeverity;
    }
    return a.library_name.localeCompare(b.library_name);
  });

  // Build markdown
  let markdown = `## 🔒 Veracode SCA Vulnerability List\n\n`;
  markdown += `### Summary\n\n`;
  markdown += `- **Total Libraries with Vulnerabilities:** ${totalLibraries}\n`;
  markdown += `- **Total CVEs:** ${totalCVEs}\n`;
  markdown += `- 🔴 Critical: ${criticalCount}\n`;
  markdown += `- 🟠 High: ${highCount}\n`;
  markdown += `- 🟡 Medium: ${mediumCount}\n`;
  markdown += `- 🟢 Low: ${lowCount}\n\n`;

  markdown += `### Vulnerabilities\n\n`;
  markdown += `*Sorted by severity (highest first), then alphabetically by library name*\n\n`;
  markdown += `| Fix ID | Library | CVEs |\n`;
  markdown += `|--------|---------|------|\n`;

  const MAX_CVES_TO_SHOW = 10;

  sortedLibraries.forEach(lib => {
    const fixId = lib.fix_id || 'N/A';
    const libraryName = `${lib.library_name} v${lib.version}`;

    // Sort CVEs within library by severity
    const sortedCVEs = lib.cves.slice().sort((a, b) => {
      return (severityOrder[a.severity] ?? 3) - (severityOrder[b.severity] ?? 3);
    });

    let cveLinks = sortedCVEs.slice(0, MAX_CVES_TO_SHOW).map(cve => {
      const emoji = severityEmojis[cve.severity] || '⚪';

      if (cve.cve.startsWith('Non-Public Vulnerability')) {
        if (cve.cve_link) {
          return `${emoji} [${cve.cve}](${cve.cve_link})`;
        } else {
          const cveId = `Unknown vuln ID`;
          return `${emoji} ${cveId}`;
        }
      } else {
        const cveId = `CVE-${cve.cve}`;
        const cveUrl = cve.cve_link || `https://nvd.nist.gov/vuln/detail/${cveId}`;
        return `${emoji} [${cveId}](${cveUrl})`;
      }
    }).join('<br>');

    if (lib.cves.length > MAX_CVES_TO_SHOW) {
      cveLinks += `<br>...and ${lib.cves.length - MAX_CVES_TO_SHOW} more`;
    }

    markdown += `| \`${fixId}\` | ${libraryName} | ${cveLinks} |\n`;
  });

  markdown += `\n---\n\n`;
  markdown += `Workflow run: ${workflow_html_url}\n\n`;
  markdown += `### 🔧 Fix SCA Issues with \`@veracode-fix\`\n\n`;
  markdown += `**Expected format:**\n`;
  markdown += `\`@veracode-fix SCA-*\` or \`@veracode-fix FIX_ID\`\n\n`;
  markdown += `**Examples:**\n`;
  markdown += `- \`@veracode-fix SCA-*\` — fix all issues\n`;
  markdown += `- \`@veracode-fix SCA-123456\` — fix specific issue using Fix ID\n`;
  markdown += `- \`@veracode-fix SCA-123,SCA-456\` — multiple issues using Fix IDs\n`;

  return markdown;
}

function createSignatureFromComment(markdown, privateKey) {
  let signature = '';
  try {
    signature = crypto
      .createSign('sha256')
      .update(markdown)
      .sign(privateKey, 'hex');
  } catch (error) {
      logger.error(`Failed to create signature for comment. Error: ${error}`);
      logger.error()
  }
  return signature;
}


function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = {
  completedRun,
  processScaVulnListingArtifacts,
  processFixForScaCommentPostArtifacts,
  formatVulnerabilityListing,
  createSignatureFromComment
};