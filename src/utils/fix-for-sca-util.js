const logger = require('./logging');
const crypto = require('crypto');
const appConfig = require('../app-config');
const { getPullRequest, postComment, listComments, listWorkflowRunArtifacts, downloadArtifact } = require('../services/github-client');
const { artifact_folder } = require('../constant');
const AdmZip = require('adm-zip');
const fsExtra = require('fs-extra');
const path = require('path');

function isValidUserCommandsSyntaxForFixForSca(userCommands) {

    // validation rules
    const fixForScaUserCommandValidationRules = [
        {
            name: 'Contains @veracode-fix',
            validate: (userCommands) => userCommands.includes('@veracode-fix')
        },
        {
            name: 'Has at least one comma-separated SCA- prefixed item after @veracode-fix',
            validate: (userCommands) => {
                const scaPattern = /@veracode-fix\s+(.+)/;
                const match = userCommands.match(scaPattern);
                if (!match) return false;

                const items = match[1].split(',').map(item => item.trim());
                return items.length > 0 && items[0].startsWith('SCA-');
            }
        }
    ];

    // Iterate over all validation rules
    for (const rule of fixForScaUserCommandValidationRules) {
        if (!rule.validate(userCommands)) {
            logger.warn(`Validation failed for rule: ${rule.name}`);
            return false;
        }
    }
    return true;
}

async function createInvalidUserCommandMessage(userCommands, comment_url) {
    const invalidUserCommandMessage =
`❌ Invalid command format.

**Received:** \`${userCommands}\`

[View comment](${comment_url})

**Expected format:**
\`@veracode-fix SCA-*\` or \`@veracode-fix SCA-ISSUE_ID\`

**Examples:**
• \`@veracode-fix SCA-*\` (fix all issues)
• \`@veracode-fix SCA-123456\` (fix specific issue)
• \`@veracode-fix SCA-123, SCA-456\` (multiple issues)`;

    return invalidUserCommandMessage;
}

function parseUserComment(userCommands) {
    let parsed_comment = [];

    // Extract text after @veracode-fix
    const scaPattern = /@veracode-fix\s+(.+)/;
    const match = userCommands.match(scaPattern);

    if (!match) {
        return parsed_comment;
    }

    // Split by comma and filter items that start with SCA-
    const items = match[1].split(',').map(item => item.trim());

    for (const item of items) {

        // If SCA-* is present, return only SCA-*
        if (items.includes('SCA-*')) {
            return 'SCA-*';
        }

        // Iterate and stop when an item doesn't start with SCA-
        if (!item.startsWith('SCA-')) {
            break;
        }

        // Check if item contains more than one word
        const words = item.split(/\s+/);
        if (words.length > 1) {
            // If first word has SCA- prefix, push only the first word
            if (words[0].startsWith('SCA-')) {
                parsed_comment.push(words[0]);
                continue;
            }
        }

        parsed_comment.push(item);
    }

    let parsed_comment_string = '';
    for (let i = 0; i < parsed_comment.length; i++) {
        parsed_comment_string += parsed_comment[i];
        if (i < parsed_comment.length - 1) {
            parsed_comment_string += ",";
        }
    }

    parsed_comment_string = parsed_comment_string.trim();

    return parsed_comment_string;
}

/**
 * Determines if a comment on a PR should trigger fix-for-sca processing
 * @param {Object} veracodeScanConfig - Scan configuration object
 * @param {Object} context - GitHub webhook context
 * @param {string} scanType - The scan type being processed
 * @returns {Promise<boolean>} True if fix-for-sca should be processed, false otherwise
 */
async function shouldProcessFixForSCAComment(veracodeScanConfig, context, scanType) {
    const doRun = Boolean('veracode_sca_scan' === scanType
        && veracodeScanConfig?.fix_for_sca?.pull_request?.trigger  // process only when it's enabled in configuration
        && context?.payload?.issue?.pull_request);  // and only when it's a PR comment
    return doRun;
}

async function findTheLatestCommentWithWorkflowRunId(octokit, owner, originalRepo, issue_number, hashedInstallationId) {
    try {
        let page = 1;
        const per_page = 30;
        let latestValidComment = null;

        // Paginate through comments until we find one with workflow_run_id
        while (true) {
            // Query GitHub comments API, sorted by created descending
            const response = await listComments(octokit, owner, originalRepo, issue_number, per_page, page);

            if (!response || !response.data || response.data.length === 0) {
                if (latestValidComment) {
                    logger.info(`Found valid bot comment with workflow_run_id for ${owner}/${originalRepo} issue #${issue_number}`);
                    return latestValidComment;
                }
                logger.warn(`No comments found for ${owner}/${originalRepo} issue #${issue_number}`);
                return null;
            }

            // Iterate through comments to find bot-created vulnerability listing comment
            for (const comment of response.data) {
                // Check if comment is created by the GitHub backend app (bot user)
                if (comment.user?.type === 'Bot') {
                    // Check if it's a vulnerability listing comment (contains workflow run ID)
                    if (comment.body && comment.body.includes('Workflow run')) {
                        // Verify installation ID is present in the comment
                        const installationIdPattern = /<!-- hash: ([a-f0-9]+) -->/;
                        const installationIdMatch = comment.body.match(installationIdPattern);

                        if (installationIdMatch && installationIdMatch[1] == hashedInstallationId) {
                            latestValidComment = comment;
                        }
                    }
                }
            }

            // If we got fewer results than per_page, we've reached the end
            if (response.data.length < per_page) {
                if (latestValidComment) {
                    logger.info(`Found valid bot comment with workflow_run_id for ${owner}/${originalRepo} issue #${issue_number}`);
                    return latestValidComment;
                }
                logger.warn(`No valid bot comment with workflow_run_id found for ${owner}/${originalRepo} issue #${issue_number}`);
                return null;
            }

            page++;
        }
    } catch (error) {
        logger.error(`Error finding latest comment with workflow run ID for ${owner}/${originalRepo} issue #${issue_number}:`, error);
        return null;
    }
}

async function verifyCommentSignature(comment) {
    try {
        if (!comment || !comment.body) {
            logger.warn(`No comment body found for signature verification`);
            return false;
        }

        // Extract signature from HTML comment at the end
        const signaturePattern = /<!-- Signature: ([a-f0-9]+) -->$/;
        const match = comment.body.match(signaturePattern);

        if (!match || !match[1]) {
            logger.warn(`No valid signature found in comment body`);
            return false;
        }

        const signatureHex = match[1];

        // Extract markdown content (everything before the signature comment)
        const markdown = comment.body.replace(/\n\n<!-- Signature: [a-f0-9]+ -->$/, '');

        // Get private key from config to derive public key
        const privateKey = appConfig().signaturePrivateKey;
        if (!privateKey) {
            logger.error(`Signature private key not found in app configuration`);
            return false;
        }
        const decodedPrivateKey = Buffer.from(privateKey, 'base64').toString();
        const privateKeyObject = crypto.createPrivateKey(decodedPrivateKey);

        // Derive public key from private key
        const publicKeyObject = crypto.createPublicKey(privateKeyObject);

        // Convert hex signature to buffer
        const signatureBuffer = Buffer.from(signatureHex, 'hex');

        // Verify the signature
        const isValid = crypto.createVerify('sha256')
            .update(markdown)
            .verify(publicKeyObject, signatureBuffer);

        if (isValid) {
            logger.info(`Comment signature verified successfully`);
        } else {
            logger.warn(`Comment signature verification failed - signature does not match`);
        }

        return isValid;
    } catch (error) {
        logger.error(`Error verifying comment signature: ${error instanceof Error ? error.message : String(error)}`);
        return false;
    }
}

async function parseOutWorkflowRunIdFromComment(latestCommentWithWorkflowRunId, host = "github.com") {
    try {
        if (!latestCommentWithWorkflowRunId || !latestCommentWithWorkflowRunId.body ) {
            logger.warn(`No comment body found to parse workflow run ID`);
            return null;
        }

        // Extract workflow run ID from the comment body
        // Pattern: "Workflow run: https://github.com/.../actions/runs/WORKFLOW_RUN_ID"
        const escapedHost = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const workflowRunPattern = new RegExp(`Workflow run:\\s*https:\\/\\/${escapedHost}\\/[^\\/]+\\/[^\\/]+\\/actions\\/runs\\/(\\d+)`);
        const match = latestCommentWithWorkflowRunId.body.match(workflowRunPattern);

        if (match && match[1]) {
            const workflow_run_id = match[1];
            logger.info(`Successfully parsed workflow_run_id: ${workflow_run_id}`);
            return workflow_run_id;
        }

        logger.warn(`Could not find workflow run ID in comment body`);
        return null;
    } catch (error) {
        logger.error(`Error parsing workflow run ID from comment:`, error);
        return null;
    }
}

async function getLatestWorkflowRunId(octokit, owner, originalRepo, issue_number, host, hashedInstallationId) {
    // find the latest comment containing workflow run id
    const latestCommentWithWorkflowRunId = await findTheLatestCommentWithWorkflowRunId(octokit, owner, originalRepo, issue_number, hashedInstallationId);
    if (latestCommentWithWorkflowRunId === null) {
        return null;
    }

    // Verify comment signature for integrity
    const isValidSignature = await verifyCommentSignature(latestCommentWithWorkflowRunId);
    if (!isValidSignature) {
        logger.warn(`Bot comment found but signature verification failed for ${owner}/${originalRepo} issue #${issue_number}`);
        return null;
    }

    // parse out the workflow run id
    const workflow_run_id = await parseOutWorkflowRunIdFromComment(latestCommentWithWorkflowRunId, host);
    return workflow_run_id;
}

async function getLatestScaScanArtifactId(octokit, owner, workflow_run_id) {
    // call workflow API to get the latest artifact id
    const artifact_name = 'Veracode Agent Based SCA Results';
    const artifact_list = await listWorkflowRunArtifacts(octokit, owner, 'veracode', workflow_run_id, artifact_name);
    const artifact_id = artifact_list?.data?.artifacts?.[0]?.id;
    return artifact_id ?? null;
}

async function shouldRunScanTypeForUserCommandFixForSca(context, host) {

    let veracodeScans = [];

    const octokit = context.octokit;
    const owner = context?.payload?.repository?.owner?.login;
    const originalRepo = context?.payload?.repository?.name;

    // Fix for SCA only concerns with issue comment
    if (context.name == 'issue_comment') {
        if (context.payload.comment?.body !== undefined && context.payload.comment?.body !== null) {
            const userCommands = context.payload.comment.body.trim();

            if (!userCommands.startsWith('@veracode-fix')) {
                return veracodeScans; // Skip process. Not a trigger for Veracode fix
            }

            // 1. get PR issue number
            const issue_number = context?.payload?.issue?.number;

            // validate user commands
            if (!isValidUserCommandsSyntaxForFixForSca(userCommands)) {
                const comment_url = context?.payload?.comment?.html_url;
                const invalidUserCommandMessage = await createInvalidUserCommandMessage(userCommands, comment_url);
                await postComment(octokit, owner, originalRepo, issue_number, invalidUserCommandMessage);
                return veracodeScans;
            }

            // prepare variables for Fix for SCA workflow
            // 2. parse input from user comment
            const parsed_user_comment = parseUserComment(userCommands);

            // if no parameter exists in the parsed comment, we don't proceed
            if (!parsed_user_comment || parsed_user_comment.trim().length === 0){
                return veracodeScans;
            }

            // 3. get PR branch
            const pull_request = await getPullRequest(octokit, owner, originalRepo, issue_number);
            const pull_request_source_branch = pull_request?.data?.head?.ref;

            // 4. get Artifact ID
            const installation_id = context.payload.installation?.id;
            const hashedInstallationId = crypto.createHash('sha256').update(String(installation_id)).digest('hex');
            const workflow_run_id = await getLatestWorkflowRunId(octokit, owner, originalRepo, issue_number, host, hashedInstallationId);
            const artifact_id = await getLatestScaScanArtifactId(octokit, owner, workflow_run_id);

            // if no artifact_id available, we can't proceed
            if (artifact_id == null) {
                return veracodeScans;
            }

            // create veracode scans
            veracodeScans.push({
                branch: pull_request_source_branch,
                // sha: pull_request?.sha?.ref,  - may not be necessary because it will be picked up later
                execute: true,
                isDefaultBranch: false,
                issue_number: issue_number,
                workflow_run_id: workflow_run_id,
                artifact_id: artifact_id,
                fix_sca_params: parsed_user_comment
            })
        }
    }
    return veracodeScans;
}

/**
 * Creates an error message for invalid Fix IDs
 * @param {Array<string>} invalidFixIds - Array of invalid Fix IDs
 * @param {string} comment_url - URL to the user's comment
 * @returns {Promise<string>} Formatted error message
 */
async function createInvalidFixIdsMessage(invalidFixIds, comment_url) {
    const invalidFixIdsMessage =
`❌ Invalid Fix ID(s) provided.

The following Fix ID(s) were not found in the vulnerability listing:
${invalidFixIds.map(id => `• \`${id}\``).join('\n')}

[View comment](${comment_url})

**Please use Fix IDs from the SCA vulnerability listing comment above.**

**Expected format:**
\`@veracode-fix SCA-*\` or \`@veracode-fix FIX_ID\`

**Examples:**
• \`@veracode-fix SCA-*\` (fix all issues)
• \`@veracode-fix SCA-122-2110\` (fix specific issue using exact Fix ID from listing)
• \`@veracode-fix SCA-122-2110,SCA-104-39\` (multiple issues)`;

    return invalidFixIdsMessage;
}

/**
 * Validates Fix IDs against the vulnerability listing from the workflow artifact
 * @param {Object} octokit - GitHub API client
 * @param {string} owner - Repository owner
 * @param {string} originalRepo - Repository name
 * @param {string} workflow_run_id - Workflow run ID
 * @param {string} parsed_user_comment - Comma-separated Fix IDs or "SCA-*"
 * @param {string} host - GitHub host
 * @returns {Promise<{valid: boolean, invalidFixIds: Array<string>}>} Validation result
 */
async function validateFixIdsAgainstVulnListing(octokit, owner, originalRepo, workflow_run_id, parsed_user_comment, host) {

    // If user wants to fix all issues (SCA-*), skip validation
    if (parsed_user_comment === 'SCA-*') {
        logger.info(`User requested to fix all issues (SCA-*), skipping Fix ID validation for ${owner}/${originalRepo} for the analytics_host: ${host}`);
        return { valid: true, invalidFixIds: [] };
    }

    try {
        // Find the sca-vuln-listing-json artifact
        const artifactRequest = await listWorkflowRunArtifacts(octokit, owner, 'veracode', workflow_run_id);
        const jsonArtifact = artifactRequest?.data?.artifacts?.find(a => a.name === "sca-vuln-listing-json");

        if (!jsonArtifact) {
            logger.warn(`SCA vuln listing artifact not found for workflow run ${workflow_run_id} in ${owner}/${originalRepo} for the analytics_host: ${host}`);
            // If artifact not found, we can't validate, so we proceed (backward compatibility)
            return { valid: true, invalidFixIds: [] };
        }

        const timestamp = new Date().toISOString();
        const artifactName = `${owner}-${originalRepo}-${timestamp}-validation`;
        const destination = `${artifact_folder}/${artifactName}`;

        // Make the tmp directory if it does not exist
        if (!fsExtra.existsSync(destination)) {
            fsExtra.mkdirSync(destination, { recursive: true });
        }

        // Download and extract JSON artifact
        const jsonFilename = `${artifact_folder}/${artifactName}-sca-vuln-listing-json.zip`;
        const jsonData = await downloadArtifact(octokit, owner, 'veracode', jsonArtifact.id, 'zip');
        fsExtra.writeFileSync(jsonFilename, Buffer.from(jsonData.data));
        const jsonZip = new AdmZip(jsonFilename);
        jsonZip.extractAllTo(`${destination}`, /*overwrite*/true);

        // Read and parse the vulnerability listing
        const vulnListingContent = fsExtra.readFileSync(`${destination}/veracode-cli.vuln.listing.json`, 'utf8');
        const vulnListingJson = JSON.parse(vulnListingContent);

        // Extract all valid Fix IDs from the vulnerability listing
        const validFixIds = new Set(vulnListingJson.map(vuln => vuln.fix_id));

        // Parse the Fix IDs from user comment
        const userFixIds = parsed_user_comment.split(',').map(id => id.trim());

        // Check which Fix IDs are invalid
        const invalidFixIds = userFixIds.filter(id => !validFixIds.has(id));

        // Clean up temporary files
        fsExtra.rmSync(destination, { recursive: true, force: true });
        fsExtra.rmSync(jsonFilename, { force: true });

        if (invalidFixIds.length > 0) {
            logger.warn(`Invalid Fix IDs found: ${invalidFixIds.join(', ')} for ${owner}/${originalRepo} for the analytics_host: ${host}`);
            return { valid: false, invalidFixIds };
        }

        logger.info(`All Fix IDs validated successfully for ${owner}/${originalRepo} for the analytics_host: ${host}`);
        return { valid: true, invalidFixIds: [] };

    } catch (error) {
        logger.error(`Error validating Fix IDs for ${owner}/${originalRepo} for the analytics_host: ${host}: ${error}`);
        // On error, proceed to avoid blocking (backward compatibility)
        return { valid: true, invalidFixIds: [] };
    }
}

// Mirrors sca-fix ApplyChange (internal/engine/patch_application.go) so both modes patch identically
function applyChange(content, change) {
  const { search, replace, content: snippet, anchor } = change;
  const action = (change.action || 'replace').toLowerCase();

  switch (action) {
    case 'replace':
      if (search == null || replace == null) {
        throw new Error("replace requires both 'search' and 'replace'");
      }
      return content.replaceAll(search, replace);

    case 'insert': {
      if (snippet == null) {
        throw new Error("insert requires 'content'");
      }
      if (!anchor || !anchor.search?.trim()) {
        return content + snippet;
      }
      const position = anchor.position?.trim().toLowerCase() === 'before' ? 'before' : 'after';
      return insertRelativeToAnchor(content, anchor.search, position, snippet);
    }

    case 'remove': {
      if (search == null && snippet == null) {
        throw new Error("remove requires 'search' or 'content'");
      }
      return content.replaceAll(search ?? snippet, '');
    }

    default:
      throw new Error(`unknown action: ${change.action}`);
  }
}

function insertRelativeToAnchor(content, anchor, position, snippet) {
  const index = content.indexOf(anchor);
  if (index === -1) {
    return content;
  }
  if (position === 'before') {
    const separator = !snippet.endsWith('\n') && !anchor.startsWith('\n') ? '\n' : '';
    return content.slice(0, index) + snippet + separator + content.slice(index);
  }
  const head = content.slice(0, index + anchor.length);
  const separator = !head.endsWith('\n') && !snippet.startsWith('\n') ? '\n' : '';
  return head + separator + snippet + content.slice(index + anchor.length);
}

function applyPatchesToContent(content, patches) {
  let result = content;
  for (const patch of patches) {
    const updated = applyChange(result, patch);
    if (updated === result) {
      logger.warn(`Patch action ${patch.action || 'replace'} made no change to ${patch.file}`);
    }
    result = updated;
  }
  return result;
}

function buildCommitMessage(effectivePatches) {
  // Lib upgrades carry upgraded_lib_ulv; cumulative patches only carry file.
  const libraries = [...new Set(effectivePatches.map(p => p.upgraded_lib_ulv).filter(Boolean))];
  const files = [...new Set(effectivePatches.map(p => p.file).filter(Boolean))];
  const heading = libraries.length > 0
    ? 'Automated security fixes for the following library upgrades:'
    : 'Automated security fixes applied to the following files:';
  const items = libraries.length > 0 ? libraries : files;

  return (
    `chore: Apply Veracode SCA security fixes\n\n` +
    `${heading}\n\n` +
    items.map(i => `- ${i}`).join('\n') +
    `\n\nFixes applied by Veracode automated SCA fix service.`
  );
}

function mapCvssToLabel(cvss3Score) {
  if (cvss3Score === null || cvss3Score === undefined) return 'N/A';
  const score = parseFloat(cvss3Score);
  if (score >= 9.0) return 'Critical';
  if (score >= 7.0) return 'High';
  if (score >= 4.0) return 'Medium';
  return 'Low';
}

function formatReportToMarkdown(report) {
  if (!report || typeof report !== 'object') {
    return '## Fix Report\n\nNo detailed report available.';
  }

  const summary = report.summary || {};
  const libraryUpgrades = report.library_upgrades || [];

  let markdown = '## Fix Report\n\n';

  const successfulCount = libraryUpgrades.filter(lib => lib.status === 'success').length;
  if (successfulCount === 0) {
    markdown += `### No Upgrades Available\n\n`;
    markdown += `Unfortunately, no automatic upgrades could be completed this time. `;
    markdown += `All identified dependencies were skipped during the upgrade process. `;
    markdown += `Review the details below to understand what prevented each upgrade from being applied.\n\n`;
  }

  markdown += `### Summary\n`;

  // Count skipped upgrades from actual library_upgrades data (not from summary field which may be wrong)
  const skippedCount = libraryUpgrades.filter(lib => lib.status === 'skipped').length;
  markdown += `- **Libraries Fixed**: ${successfulCount} successful, ${skippedCount} skipped\n`;

  const filesChanged = new Set();
  libraryUpgrades.forEach(lib => {
    if (lib.file_changes) {
      lib.file_changes.forEach(fc => filesChanged.add(fc.file_path));
    }
  });
  markdown += `- **Files Changed**: ${filesChanged.size} file${filesChanged.size !== 1 ? 's' : ''} modified\n`;
  markdown += `- **Code Modifications**: ${summary.total_changes || 0} total (manifest: ${summary.manifest_changes || 0}, first-party: ${summary.first_party_changes || 0})\n\n`;

  if (libraryUpgrades.length > 0) {
    const successfulUpgrades = libraryUpgrades.filter(lib => lib.status === 'success');
    if (successfulUpgrades.length > 0) {
      markdown += `### Successful Upgrades\n\n`;
      for (const lib of successfulUpgrades) {
        markdown += `- ${lib.library_name} (${lib.from_version} → ${lib.to_version})\n`;

        const depType = lib.transitive ? 'Transitive' : 'Direct';
        markdown += `  - **Dependency Type**: ${depType}\n`;

        if (lib.max_severity || lib.severity_label) {
          const severityLabel = lib.severity_label || mapCvssToLabel(lib.max_severity);
          markdown += `  - **Max Severity**: ${lib.max_severity} (${severityLabel})\n`;
        }

        if (lib.cves_addressed_info && lib.cves_addressed_info.length > 0) {
          const cveTexts = lib.cves_addressed_info.map(cveInfo => {
            return `${cveInfo.cve_id} (CVSS3: ${cveInfo.severity || cveInfo.cvss3_score})`;
          });
          markdown += `  - **CVEs Fixed**: ${cveTexts.join(', ')}\n`;
        } else if (lib.cves_addressed && lib.cves_addressed.length > 0) {
          const cveTexts = lib.cves_addressed.map(cve => {
            return `${cve} (CVSS3: ${lib.max_severity || 'N/A'})`;
          });
          markdown += `  - **CVEs Fixed**: ${cveTexts.join(', ')}\n`;
        }

        if (lib.file_changes && lib.file_changes.length > 0) {
          // Format: "Updated {change_type} + N file(s)"
          // Assumes all file_changes have the same change_type (manifest or first_party_code)
          const changeType = lib.file_changes[0].change_type === 'first_party_code' ? 'first-party code' : 'manifest';
          const fileCount = lib.file_changes.length - 1;
          markdown += `  - **Changes**: Updated ${changeType} + ${fileCount} file(s)\n`;

          lib.file_changes.forEach(fc => {
            markdown += `    - File Changed: ${fc.file_path}\n`;
          });
        }

        if (lib.reasoning) {
          markdown += `  - **Reasoning**: ${lib.reasoning.summary || 'N/A'}\n`;
        }

        markdown += '\n';
      }
    }

    // Order: Success -> Partial -> Failed -> Skipped, matching sca-fix
    const partialUpgrades = libraryUpgrades.filter(lib => lib.status === 'partial');
    if (partialUpgrades.length > 0) {
      markdown += `### Partial Upgrades\n\n`;
      for (const lib of partialUpgrades) {
        markdown += `- ${lib.library_name} (${lib.from_version} → ${lib.to_version})\n`;

        const depType = lib.transitive ? 'Transitive' : 'Direct';
        markdown += `  - **Dependency Type**: ${depType}\n`;

        if (lib.reasoning) {
          markdown += `  - **Reasoning**: ${lib.reasoning.summary || 'N/A'}\n`;
        }

        markdown += '\n';
      }
    }

    const failedUpgrades = libraryUpgrades.filter(lib => lib.status === 'failed');
    if (failedUpgrades.length > 0) {
      markdown += `### Failed Upgrades\n\n`;
      for (const lib of failedUpgrades) {
        markdown += `- ${lib.library_name} (${lib.from_version} → ${lib.to_version})\n`;

        const depType = lib.transitive ? 'Transitive' : 'Direct';
        markdown += `  - **Dependency Type**: ${depType}\n`;

        if (lib.failure_reason) {
          markdown += `  - **Reasoning**: ${lib.failure_reason}\n`;
        }

        markdown += '\n';
      }
    }

    const skippedUpgrades = libraryUpgrades.filter(lib => lib.status === 'skipped');
    if (skippedUpgrades.length > 0) {
      markdown += `### Skipped Upgrades\n\n`;
      for (const lib of skippedUpgrades) {
        markdown += `- ${lib.library_name} (${lib.from_version} → ${lib.to_version})\n`;

        const depType = lib.transitive ? 'Transitive' : 'Direct';
        markdown += `  - **Dependency Type**: ${depType}\n`;

        if (lib.failure_reason) {
          markdown += `  - **Reasoning**: ${lib.failure_reason}\n`;
        }

        markdown += '\n';
      }
    }
  }

  return markdown;
}

// Same text the action posts for a polling-mode fix PR (veracode-fix-for-sca upload-pr-comment.js)
function generatePrCreatedCommentBody(prUrl) {
  return `## Veracode Fix for SCA - Pull Request Created
**PR:** ${prUrl || 'N/A'}

This PR contains updates for vulnerable dependencies.

### Next Steps:
1. Review the changes in the Fix for SCA PR.
2. Verify that tests pass.
3. Merge the PR to apply the dependency updates.
4. Re-run the SCA scan to verify the fixes.`;
}

function generateNoFixesCommentBody(reportMd, workflowUrl) {
  const templatePath = path.join(__dirname, '../templates/sca-fix-no-pr-comment.md');

  try {
    let template = fsExtra.readFileSync(templatePath, 'utf8');

    const detailsSection = reportMd ? `<details>
<summary>Details Report</summary>

${reportMd}

</details>` : '';

    template = template.replace('{{DETAILS_SECTION}}', detailsSection);
    template = template.replace('{{WORKFLOW_URL}}', workflowUrl);

    return template;
  } catch (error) {
    logger.warn(`Failed to read comment template from ${templatePath}, using default template. Error: ${error.message}`);

    return `## Veracode Fix for SCA

No automated fixes were generated.

[View Workflow Run](${workflowUrl})
`;
  }
}

module.exports = {
    isValidUserCommandsSyntaxForFixForSca,
    shouldRunScanTypeForUserCommandFixForSca,
    parseUserComment,
    shouldProcessFixForSCAComment,
    getLatestWorkflowRunId,
    findTheLatestCommentWithWorkflowRunId,
    verifyCommentSignature,
    parseOutWorkflowRunIdFromComment,
    getLatestScaScanArtifactId,
    createInvalidFixIdsMessage,
    validateFixIdsAgainstVulnListing,
    applyPatchesToContent,
    buildCommitMessage,
    mapCvssToLabel,
    formatReportToMarkdown,
    generatePrCreatedCommentBody,
    generateNoFixesCommentBody,
};
