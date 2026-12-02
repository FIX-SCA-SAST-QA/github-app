const crypto = require('crypto');
const { createProbot } = require('./probot-octokit');
const logger = require('../utils/logging');
const axios = require('axios');
const { HttpStatusCode } = axios;
const { getConfigByHost } = require('./service');
const probotManager = require('./probotManager');
const appConfig = require('../app-config');
const {
  findExistingPRByBranch,
  createFixBranch,
  postComment,
  createPullRequest,
  getWorkflowRun,
  getRef,
  updateRef,
  getCommit,
  createCommit,
  getTree,
  createTree,
  getBlob,
  createBlob
} = require('./github-client');
const { mapConcurrent, decryptSensitiveFields } = require('../utils/util');
const { applyPatchesToContent, buildCommitMessage, formatReportToMarkdown, generatePrCreatedCommentBody, generateNoFixesCommentBody } = require('../utils/fix-for-sca-util');
const { getFixRequest, claimFixRequest } = require('./fixRequestRepository');

function computePatchHash(effectivePatches) {
  return crypto.createHash('sha256').update(JSON.stringify(effectivePatches)).digest('hex').substring(0, 8);
}

/**
 * Builds a Probot for the host captured from the webhook; null if the host has no app config.
 */
async function getProbotForHost(host) {
  const config = await getConfigByHost(host);
  if (!config) {
    return null;
  }

  decryptSensitiveFields(config.probotapp);

  const probotOptions = {
    appId: config.probotapp?.appId,
    privateKey: config.probotapp?.privateKey,
    secret: config.probotapp?.webhookSecret
  };

  if (host !== appConfig().github_hostName) {
    probotOptions.baseUrl = `https://${host}/api/v3`;
    probotOptions.host = host;
    probotOptions.port = 443;
  }

  // Never cache: the webhook route loads event handlers only into instances it creates
  return probotManager.getInstance(host, probotOptions.appId) ?? createProbot(probotOptions);
}

/**
 * Handles the SCA fix job completion callback from sentinel-backend.
 */
async function handleFixCompletion(payload, res) {
  const {
    correlation_id,
    workflow_run_id,
    fix_job_id,
    status,
    error,
    lib_upgrades,
    cumulative_patches,
    generated_report
  } = payload;

  const uuidV4Regex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const idChecks = [
    ['correlation_id', correlation_id, uuidV4Regex, 'valid UUID'],
    ['workflow_run_id', workflow_run_id, /^\d+$/, 'numeric']
  ];
  for (const [name, value, pattern, expected] of idChecks) {
    if (!value || !pattern.test(String(value))) {
      const message = value ? `${name} must be ${expected}` : `Missing ${name}`;
      logger.error(`[CALLBACK_VALIDATION] ${message} for job ${fix_job_id}`);
      res.status(HttpStatusCode.BadRequest).json({
        status: HttpStatusCode.BadRequest,
        message
      });
      return;
    }
  }

  if (!['COMPLETED', 'FAILED'].includes(status)) {
    res.status(HttpStatusCode.BadRequest).json({
      status: HttpStatusCode.BadRequest,
      message: `Invalid status: ${status}. Expected COMPLETED or FAILED`
    });
    return;
  }

  if (error && typeof error !== 'string') {
    logger.warn(`[CALLBACK_VALIDATION] error field is ${typeof error}, expected string`);
  }

  // The endpoint is unauthenticated, so only correlation_ids recorded at webhook time count
  let fixRequest;
  try {
    fixRequest = await getFixRequest(correlation_id);
  } catch (error) {
    logger.error(`[FIX_COMPLETION_DB_ERROR] ${error.message}`);
    res.status(HttpStatusCode.InternalServerError).json({
      status: HttpStatusCode.InternalServerError,
      message: 'Database error'
    });
    return;
  }

  if (!fixRequest) {
    logger.warn(`[FIX_COMPLETION_NOT_FOUND] Not authorized: correlation=${correlation_id}`);
    res.status(HttpStatusCode.BadRequest).json({
      status: HttpStatusCode.BadRequest,
      message: 'Fix request not found (not in webhook verification records)'
    });
    return;
  }

  const { installation_id, repository, ref_name, issue_number, api_url, host: webhook_host } = fixRequest;
  const [repository_owner, repositoryName] = repository.split('/');

  if (!ref_name || !issue_number) {
    logger.error(`[FIX_COMPLETION_CONTEXT_ERROR] Missing ref_name or issue_number in database for correlation=${correlation_id}`);
    res.status(HttpStatusCode.BadRequest).json({
      status: HttpStatusCode.BadRequest,
      message: 'Missing context in database: ref_name or issue_number'
    });
    return;
  }

  const probot = await getProbotForHost(webhook_host);
  if (!probot) {
    logger.error(`[FIX_COMPLETION_HOST_ERROR] No GitHub App config for host ${webhook_host}, correlation=${correlation_id}`);
    res.status(HttpStatusCode.NotFound).json({
      status: HttpStatusCode.NotFound,
      message: `Unknown GitHub host: ${webhook_host}`
    });
    return;
  }

  // Claim atomically before any GitHub work, so concurrent callbacks for one
  // correlation_id cannot both reach branch and PR creation
  let claimed;
  try {
    claimed = await claimFixRequest(correlation_id);
  } catch (error) {
    logger.error(`[FIX_COMPLETION_DB_ERROR] ${error.message}`);
    res.status(HttpStatusCode.InternalServerError).json({
      status: HttpStatusCode.InternalServerError,
      message: 'Database error'
    });
    return;
  }

  if (!claimed) {
    logger.info(`[FIX_COMPLETION_ALREADY_PROCESSED] job=${fix_job_id}, correlation=${correlation_id}`);
    res.status(HttpStatusCode.Ok).json({
      status: HttpStatusCode.Ok,
      message: 'Callback already processed'
    });
    return;
  }

  logger.info(`[FIX_COMPLETION] job=${fix_job_id}, status=${status}, repo=${repository}, pr=#${issue_number}, correlation=${correlation_id}`);

  try {
    // Installation-level auth, so private repos are reachable
    const octokit = await probot.auth(installation_id);

    // One patch set for both hashing and applying, so the branch name identifies its contents
    const effectivePatches = cumulative_patches?.length > 0
      ? cumulative_patches
      : lib_upgrades;

    // A failed job and an empty patch set look the same on the PR
    if (status === 'FAILED' || !effectivePatches || effectivePatches.length === 0) {
      logger.warn(`No patches to apply for job ${fix_job_id}, status=${status}${error ? `, error=${error}` : ''}`);

      await postNoFixesComment(octokit, repository_owner, repositoryName, issue_number, api_url, workflow_run_id, generated_report);

      res.status(HttpStatusCode.Ok).json({
        status: HttpStatusCode.Ok,
        message: status === 'FAILED' ? 'Fix job failed' : 'No patches to apply for this job',
        issue_number: issue_number,
        pull_request_url: null
      });
      return;
    }

    const diffShortHash = computePatchHash(effectivePatches);
    const fixBranchName = `scafix-${diffShortHash}-${ref_name}`;

    // An identical patch set already has an open PR: comment on it, creating nothing
    let prData = await findExistingPRByBranch(octokit, repository_owner, repositoryName, fixBranchName);

    if (prData) {
      logger.info(`Reusing existing fix PR for ${fixBranchName}: ${prData.html_url}`);
    } else {
      // Idempotent: createFixBranch treats an existing branch as success
      await createFixBranch(octokit, repository_owner, repositoryName, ref_name, fixBranchName);

      await applyPatchesAndCommit(
        octokit,
        repository_owner,
        repositoryName,
        fixBranchName,
        ref_name,
        effectivePatches
      );

      prData = await createFixPullRequest(
        octokit,
        repository_owner,
        repositoryName,
        ref_name,
        fixBranchName,
        generated_report
      );
    }

    // Comment goes on the original PR where the fix was requested, not on the fix PR
    await postPrCreatedComment(octokit, repository_owner, repositoryName, issue_number, prData.html_url);
    logger.info(`[FIX_COMPLETION_DONE] job=${fix_job_id}, pr=${prData.html_url}`);

    res.status(HttpStatusCode.Ok).json({
      status: HttpStatusCode.Ok,
      message: 'Fix completion processed successfully',
      issue_number: issue_number,
      pull_request_url: prData.html_url
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const errorStack = error instanceof Error ? error.stack : '';

    logger.error(
      JSON.stringify({
        tag: 'FIX_COMPLETION_HANDLER_ERROR',
        job_id: fix_job_id,
        message: errorMessage,
        stacktrace: errorStack
      })
    );

    // 200 OK: the request is already claimed, so a backend retry cannot reprocess it
    if (!res.headersSent) {
      res.status(HttpStatusCode.Ok).json({
        status: 'error',
        message: 'Fix processing failed',
        jobId: fix_job_id,
        error: errorMessage
      });
    }
  }
}

async function applyPatchesAndCommit(
  octokit,
  owner,
  repo,
  branch,
  baseBranch,
  effectivePatches
) {
  try {
    const baseRefData = await getRef(octokit, owner, repo, `heads/${baseBranch}`);

    const baseCommitSha = baseRefData.object.sha;
    const baseCommitData = await getCommit(octokit, owner, repo, baseCommitSha);

    const baseTreeSha = baseCommitData.tree.sha;

    // Two input shapes arrive here: cumulative patches as {file, changes: [...]} and
    // lib upgrades as {upgraded_lib_ulv, patches: [{file, changes: [...]}]}
    const allPatches = [];
    const filesModified = new Set();

    for (const item of effectivePatches) {
      if (item.file && item.changes && Array.isArray(item.changes)) {
        for (const change of item.changes) {
          allPatches.push({
            file: item.file,
            ...change
          });
          filesModified.add(item.file);
        }
      } else if (item.patches && Array.isArray(item.patches)) {
        for (const patch of item.patches) {
          if (patch.changes && Array.isArray(patch.changes)) {
            for (const change of patch.changes) {
              allPatches.push({
                file: patch.file,
                ...change,
                lib_name: item.upgraded_lib_ulv
              });
              filesModified.add(patch.file);
            }
          } else {
            // Old format - patch has direct action field
            allPatches.push({ ...patch, lib_name: item.upgraded_lib_ulv });
            filesModified.add(patch.file);
          }
        }
      }
    }

    logger.info(
      `Processing ${filesModified.size} files with ${allPatches.length} patches: ` +
      `${[...filesModified].map(p => `"${p}"`).join(', ')}`
    );

    if (filesModified.size === 0) {
      logger.warn('No files to modify');
      return;
    }

    let baseTree = new Map();
    const treePathsByBasename = new Map();
    try {
      const treeData = await getTree(octokit, owner, repo, baseTreeSha, true);
      if (treeData.truncated) {
        logger.warn(`Base tree ${baseTreeSha} is truncated; path resolution may be incomplete`);
      }
      baseTree = new Map(treeData.tree.map(item => [item.path, item]));
      for (const item of treeData.tree) {
        if (item.type !== 'blob') continue;
        const basename = item.path.split('/').pop();
        if (!treePathsByBasename.has(basename)) {
          treePathsByBasename.set(basename, []);
        }
        treePathsByBasename.get(basename).push(item.path);
      }
    } catch (error) {
      logger.error(`Failed to fetch base tree for SHA ${baseTreeSha}:`, error.message);
      throw error;
    }

    // Patch paths arrive in one of two conventions: repo-root-relative ("app/pom.xml")
    // from sca-fix in fire-and-forget mode, or relative to the scanned module ("pom.xml"
    // for a file that lives at "app/pom.xml") from the archive route, where the worker
    // derives paths from a git diff inside the extracted module. Resolve against the real
    // tree so patches land on the existing file either way.
    const resolveTreePath = (filePath) => {
      if (baseTree.has(filePath)) {
        // A path containing a separator is already repo-root-relative, so an exact match
        // is unambiguous. Only a bare filename is suspect: it matches at the repo root
        // while the file actually intended may be a same-named one inside a module.
        if (!filePath.includes('/')) {
          const candidates = treePathsByBasename.get(filePath) || [];
          if (candidates.length > 1) {
            logger.warn(
              `[PATH_EXACT_MATCH_AMBIGUOUS] "${filePath}" matched at the repo root, but ${candidates.length} files share that name: ${candidates.join(', ')}. ` +
              `Using the repo-root match; if that is wrong, the source should emit a repo-root-relative path (fire-and-forget mode does).`
            );
          }
        }
        return filePath;
      }
      const candidates = treePathsByBasename.get(filePath.split('/').pop()) || [];
      const suffixMatches = candidates.filter(p => p.endsWith(`/${filePath}`));
      const matches = suffixMatches.length > 0 ? suffixMatches : candidates;
      if (matches.length === 1) {
        logger.info(`[PATH_RESOLVED] "${filePath}" -> "${matches[0]}"`);
        return matches[0];
      }
      if (matches.length > 1) {
        throw new Error(`Ambiguous patch path "${filePath}": matches ${matches.join(', ')}`);
      }
      throw new Error(`Patch path "${filePath}" not found in ${baseBranch} tree`);
    };

    const processFile = async (filePath) => {
      let fileContent = '';
      const actualFilePath = resolveTreePath(filePath);
      const treeItem = baseTree.get(actualFilePath);

      if (treeItem && treeItem.type === 'blob') {
        try {
          // Decode the Base64 ourselves so exact byte sequences survive (tabs vs spaces)
          const blobData = await getBlob(octokit, owner, repo, treeItem.sha);

          if (!blobData || blobData.encoding !== 'base64') {
            throw new Error(
              `Unexpected GitHub blob response for ${filePath}: encoding=${blobData?.encoding}`
            );
          }

          if (typeof blobData.content !== 'string') {
            throw new Error(
              `Unexpected GitHub blob content type for ${filePath}: ${typeof blobData.content}`
            );
          }

          // GitHub wraps Base64 across lines
          const base64Content = blobData.content.replace(/\s/g, '');
          const fileBuffer = Buffer.from(base64Content, 'base64');

          fileContent = fileBuffer.toString('utf8');
        } catch (blobError) {
          throw new Error(`Failed to read ${actualFilePath}: ${blobError.message}`);
        }
      } else {
        throw new Error(`Resolved path "${actualFilePath}" is not a file in ${baseBranch}`);
      }

      const patchesForFile = allPatches.filter(p => p.file === filePath);
      let modifiedContent = applyPatchesToContent(fileContent, patchesForFile);

      const originalCRLFCount = (fileContent.match(/\r\n/g) || []).length;
      const originalLFCount = (fileContent.replace(/\r\n/g, '\n').match(/\n/g) || []).length;

      // Restore CRLF only when the original file used it uniformly. Forcing CRLF on a
      // mixed-ending file rewrites every line and buries the real change in whitespace.
      const isUniformlyCRLF = originalCRLFCount > 0 && originalCRLFCount === originalLFCount;
      if (isUniformlyCRLF && modifiedContent.length > 0) {
        modifiedContent = modifiedContent.replace(/\r?\n/g, '\r\n');
      }

      const blobData = await createBlob(octokit, owner, repo, modifiedContent, 'utf-8');

      return {
        path: actualFilePath,
        mode: treeItem?.mode || '100644',
        type: 'blob',
        sha: blobData.sha
      };
    };

    const filesModifiedArray = Array.from(filesModified);
    const results = await mapConcurrent(filesModifiedArray, processFile, 8);

    const failures = results
      .map((r, i) => ({ result: r, index: i }))
      .filter(({ result }) => result.status === 'rejected');

    if (failures.length > 0) {
      const failedFiles = failures
        .map(({ result, index }) => `${filesModifiedArray[index]}: ${result.reason}`)
        .join('; ');
      throw new Error(`Failed to process files: ${failedFiles}`);
    }

    const treeEntries = results.map(r => r.value);

    const treeData = await createTree(octokit, owner, repo, baseTreeSha, treeEntries);

    const commitMessage = buildCommitMessage(effectivePatches);
    const commitData = await createCommit(octokit, owner, repo, commitMessage, treeData.sha, [baseCommitSha]);

    // branch arrives as a bare name (e.g. 'scafix-ab12cd34-main'), not a full ref
    const refName = branch.startsWith('refs/heads/') ? branch : `heads/${branch}`;
    await updateRef(octokit, owner, repo, refName, commitData.sha, true);

    logger.info(`Applied patches and created commit ${commitData.sha}`);
  } catch (error) {
    logger.error(`Error applying patches: ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  }
}


async function createFixPullRequest(octokit, owner, repo, baseBranch, fixBranch, generatedReport) {
  try {
    const title = `[Veracode Fix for SCA] ${fixBranch}`;

    const disclaimer = `Fix for SCA is currently in limited availability. AI can make mistakes, so please review suggested fixes before applying them. If you run into unexpected behavior, contact Veracode support (support@veracode.com).\n\n`;

    let body = disclaimer;
    if (generatedReport) {
      body += formatReportToMarkdown(generatedReport);
    } else {
      body += `# Fix Report\n\nNo detailed report available.`;
    }

    const { data: prData } = await createPullRequest(octokit, owner, repo, title, fixBranch, baseBranch, body);

    logger.info(`Created pull request #${prData.number} in ${owner}/${repo}`);
    return prData;
  } catch (error) {
    // The PR appeared after the lookup (e.g. a concurrent callback with the same patch set)
    if (error.status === 422 && error.message?.includes('A pull request already exists')) {
      const existing = await findExistingPRByBranch(octokit, owner, repo, fixBranch);
      if (existing) {
        logger.info(`Reusing existing fix PR for ${fixBranch}: ${existing.html_url}`);
        return existing;
      }
    }
    logger.error(`Failed to create PR: ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  }
}


async function postPrCreatedComment(octokit, owner, repo, originalPrNumber, fixPrUrl) {
  try {
    await postComment(octokit, owner, repo, originalPrNumber, generatePrCreatedCommentBody(fixPrUrl));
    logger.info(`Posted result comment on PR #${originalPrNumber} in ${owner}/${repo}`);
  } catch (error) {
    logger.error(`Failed to post comment: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function postNoFixesComment(octokit, owner, repo, issueNumber, apiUrl, workflowRunId, generatedReport) {
  try {
    const workflowUrl = await getFixWorkflowRunUrl(octokit, owner, apiUrl, workflowRunId);
    const commentBody = generateNoFixesCommentBody(generatedReport ? formatReportToMarkdown(generatedReport) : '', workflowUrl);

    await postComment(octokit, owner, repo, issueNumber, commentBody);
    logger.info(`Posted 'no patches' comment on PR #${issueNumber}${generatedReport ? ' with details report' : ''}`);
  } catch (commentError) {
    logger.warn(`Failed to post 'no patches' comment on PR #${issueNumber}: ${commentError.message}`);
  }
}

// The callback is unauthenticated, so link the run only once GitHub confirms it; else the Actions page
async function getFixWorkflowRunUrl(octokit, owner, apiUrl, workflowRunId) {
  const defaultRepo = appConfig().defaultOrganisationRepositoryName;
  try {
    const { data } = await getWorkflowRun(octokit, owner, defaultRepo, workflowRunId);
    return data.html_url;
  } catch (error) {
    logger.warn(`Fix workflow run ${workflowRunId} not found in ${owner}/${defaultRepo}: ${error.message}`);
    const webUrl = apiUrl ? apiUrl.replace('/api/v3', '').replace('api.github.com', 'github.com') : 'https://github.com';
    return `${webUrl}/${owner}/${defaultRepo}/actions`;
  }
}

module.exports = {
  handleFixCompletion
};