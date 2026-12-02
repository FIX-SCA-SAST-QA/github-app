const logger = require('../utils/logging');

const PREMATURE_CLOSE_RETRIES = 3;

function isPrematureClose(error) {
    return error?.message?.includes('Premature close');
}

async function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function createInstallationAccessToken(octokit, installation_id, repository_ids) {
    return await octokit.apps.createInstallationAccessToken({ installation_id, repository_ids })
}

async function getContent(octokit, owner, repo, path) {
    return await octokit.repos.getContent({ owner, repo, path });
}

async function createDispatchEvent(octokit, owner, repo, event_type, client_payload) {
    return await octokit.repos.createDispatchEvent({ owner, repo, event_type, client_payload });
}

async function updateCheck(octokit, owner, repo, checkRunId, status, conclusion, output, timeout = 45000 ) {
    const requestData = {
        owner,
        repo,
        check_run_id: checkRunId,
        status,
        output,
        request: {
            timeout
        }
    };

    if (status === 'completed' && conclusion) {
        requestData.conclusion = conclusion;
    }

    try {
        logger.info(
            `[updateCheck] Sending request - ` +
            `owner: ${owner}, ` +
            `repo: ${repo}, ` +
            `checkRunId: ${checkRunId}, ` +
            `status: ${status}, ` +
            `conclusion: ${conclusion || 'none'}, ` +
            `annotations: ${output?.annotations?.length || 0}, ` +
            `timeout: ${timeout}`
        );

        const response = await octokit.checks.update(requestData);

        logger.info(
            `[updateCheck] Request successful - ` +
            `statusCode: ${response?.status}, ` +
            `statusText: ${response?.statusText || 'OK'}, ` +
            `requestId: ${response?.headers?.['x-github-request-id'] || 'unavailable'}`
        );

        return response;
    } catch (error) {
        const responseReceived = !!error?.response;
        const statusCode = error?.response?.status || error?.status;

        logger.error(
            `[updateCheck] Request failed - ` +
            `responseReceived: ${responseReceived}, ` +
            `statusCode: ${statusCode || 'no-response'}, ` +
            `statusText: ${error?.response?.statusText || 'unknown'}, ` +
            `code: ${error?.code || error?.cause?.code || 'unknown'}, ` +
            `requestId: ${error?.response?.headers?.['x-github-request-id'] || error?.headers?.['x-github-request-id'] || 'unavailable'}, ` +
            `message: ${error?.message}`
        );

        throw error;
    }
}

async function getChecks(
    octokit,
    owner,
    repo,
    checkRunId,
    timeout = 45000
) {
    try {
        const response = await octokit.checks.get({
            owner,
            repo,
            check_run_id: checkRunId,
            request: {
                timeout
            }
        });

        logger.info(
            `[getChecks] Request successful - ` +
            `checkRunId: ${checkRunId}, ` +
            `statusCode: ${response?.status}, ` +
            `statusText: ${response?.statusText || 'OK'}, ` +
            `requestId: ${response?.headers?.['x-github-request-id'] || 'unavailable'}`
        );

        return response;
    } catch (error) {
        const responseReceived = !!error?.response;
        const statusCode = error?.response?.status || error?.status;

        logger.error(
            `[getChecks] Request failed - ` +
            `checkRunId: ${checkRunId}, ` +
            `responseReceived: ${responseReceived}, ` +
            `statusCode: ${statusCode || 'no-response'}, ` +
            `statusText: ${error?.response?.statusText || 'unknown'}, ` +
            `code: ${error?.code || error?.cause?.code || 'unknown'}, ` +
            `requestId: ${error?.response?.headers?.['x-github-request-id'] || error?.headers?.['x-github-request-id'] || 'unavailable'}, ` +
            `message: ${error?.message}`
        );

        throw error;
    }
}

async function createFork(octokit, owner, repo, organization, name, default_branch_only) {
    return await octokit.rest.repos.createFork({ owner, repo, organization, name, default_branch_only });
}

async function listWorkflowRunArtifacts(octokit, owner, repo, run_id, name = undefined) {
    let lastError;
    for (let attempt = 1; attempt <= PREMATURE_CLOSE_RETRIES; attempt++) {
        try {
            return await octokit.rest.actions.listWorkflowRunArtifacts({ owner, repo, run_id, name: name });
        } catch (error) {
            if (isPrematureClose(error) && attempt < PREMATURE_CLOSE_RETRIES) {
                const delay = attempt * 1000;
                logger.warn(`[listWorkflowRunArtifacts] Premature close for ${owner}/${repo} run ${run_id}, retrying (attempt ${attempt}/${PREMATURE_CLOSE_RETRIES - 1}) after ${delay}ms`);
                await sleep(delay);
                lastError = error;
                continue;
            }
            throw error;
        }
    }
    throw lastError;
}

async function getWorkflowRun(octokit, owner, repo, run_id) {
    return await octokit.rest.actions.getWorkflowRun({ owner, repo, run_id });
}

async function downloadArtifact(octokit, owner, repo, artifact_id, archive_format) {
    return await octokit.rest.actions.downloadArtifact({ owner, repo, artifact_id, archive_format });
}

async function downloadJobLogsForWorkflowRun(octokit, owner, repo, job_id) {
    return await octokit.rest.actions.downloadJobLogsForWorkflowRun({ owner, repo, job_id });
}

async function getRepoDetails(octokit, owner, repo) {
    return await octokit.repos.get({ owner, repo });
}

async function enableIssueTab(octokit, owner, repo, has_issues) {
    return await octokit.repos.update({ owner, repo, has_issues});
}

async function getBranch(octokit, owner, repo, branch) {
    return await octokit.repos.getBranch({ owner, repo, branch});
}

async function listLanguages(octokit, owner, repo) {
    return await octokit.rest.repos.listLanguages({ owner, repo });
}

async function postComment(octokit, owner, repo, issue_number, body) {
    return await octokit.rest.issues.createComment({ owner, repo, issue_number, body })
}

async function createPullRequest(octokit, owner, repo, title, head, base, body) {
    return await octokit.rest.pulls.create({ owner, repo, title, head, base, body });
}

async function getPullRequest(octokit, owner, repo, pull_number) {
    return await octokit.rest.pulls.get({ owner, repo, pull_number });
}

async function listComments(octokit, owner, repo, issue_number, per_page, page ) {
    return await octokit.rest.issues.listComments({owner, repo, issue_number, per_page, page});
}

async function addReactionToComment(octokit, owner, repo, comment_id, emoji) {
    return await octokit.rest.reactions.createForIssueComment({ owner, repo, comment_id, content: emoji });
}

async function getLatestCommitShaByBranch(octokit, owner, repo, branch) {
    const response = await octokit.rest.repos.getBranch({ owner, repo, branch});
    return response.data.commit.sha;
}

async function getAllOrgRepos(octokit, org) {
    const repos = [];
    const perPage = 20;
    let page = 1;

    while (true) {
        const response = await octokit.rest.repos.listForOrg({
            org,
            type: "all",
            per_page: perPage,
            page,
        });

        let pageRepos = response.data || [];
        const pageReposData = pageRepos.map(repo => ({
            id: repo.id,
            name: repo.name,
            full_name: repo.full_name,
            private: repo.private,
            archived: repo.archived,
            disabled: repo.disabled,
            default_branch: repo.default_branch,
            language: repo.language,
            html_url: repo.html_url,
            clone_url: repo.clone_url,
            owner: {
                login: repo.owner?.login,
                type: repo.owner?.type,
                id: repo.owner?.id,
            },
        }));

        repos.push(...pageReposData);

        if (pageRepos.length < perPage) {
            break;
        }

        page++;
    }

    return repos;
}

// Find existing PR by branch name
async function findExistingPRByBranch(octokit, owner, repo, branchName) {
  try {
    const { data: prs } = await octokit.rest.pulls.list({
      owner,
      repo,
      head: `${owner}:${branchName}`,
      state: 'open',
    });
    return prs[0] || null;
  } catch (error) {
    logger.warn(`Failed to search for existing PRs: ${error.message}`);
    return null;
  }
}

// Git data API wrappers: each returns the payload of the matching
// https://docs.github.com/rest/git endpoint.
async function getRef(octokit, owner, repo, ref) {
    const { data } = await octokit.rest.git.getRef({ owner, repo, ref });
    return data;
}

async function createRef(octokit, owner, repo, ref, sha) {
    const { data } = await octokit.rest.git.createRef({ owner, repo, ref, sha });
    return data;
}

async function updateRef(octokit, owner, repo, ref, sha, force = false) {
    const { data } = await octokit.rest.git.updateRef({ owner, repo, ref, sha, force });
    return data;
}

async function getCommit(octokit, owner, repo, commit_sha) {
    const { data } = await octokit.rest.git.getCommit({ owner, repo, commit_sha });
    return data;
}

async function createCommit(octokit, owner, repo, message, tree, parents) {
    const { data } = await octokit.rest.git.createCommit({ owner, repo, message, tree, parents });
    return data;
}

async function getTree(octokit, owner, repo, tree_sha, recursive = false) {
    // GitHub reads any value of `recursive` as true, so only send it when asked for.
    const params = { owner, repo, tree_sha };
    if (recursive) {
        params.recursive = true;
    }
    const { data } = await octokit.rest.git.getTree(params);
    return data;
}

async function createTree(octokit, owner, repo, base_tree, tree) {
    const { data } = await octokit.rest.git.createTree({ owner, repo, base_tree, tree });
    return data;
}

async function getBlob(octokit, owner, repo, file_sha) {
    const { data } = await octokit.rest.git.getBlob({ owner, repo, file_sha });
    return data;
}

async function createBlob(octokit, owner, repo, content, encoding) {
    const { data } = await octokit.rest.git.createBlob({ owner, repo, content, encoding });
    return data;
}

// Create a new branch for the fixes
async function createFixBranch(octokit, owner, repo, baseBranch, newBranch) {
  try {
    const refData = await getRef(octokit, owner, repo, `heads/${baseBranch}`);

    await createRef(octokit, owner, repo, `refs/heads/${newBranch}`, refData.object.sha);

    logger.info(`Created branch ${newBranch} from ${baseBranch}`);
  } catch (error) {
    if (error.message?.includes('Reference already exists')) {
      logger.info(`Branch ${newBranch} already exists, using existing branch`);
    } else {
      throw error;
    }
  }
}

module.exports = {
    createInstallationAccessToken,
    getContent,
    createDispatchEvent,
    updateCheck,
    createFork,
    listWorkflowRunArtifacts,
    getWorkflowRun,
    downloadArtifact,
    downloadJobLogsForWorkflowRun,
    getRepoDetails,
    enableIssueTab,
    getBranch,
    getChecks,
    listLanguages,
    postComment,
    createPullRequest,
    getPullRequest,
    listComments,
    addReactionToComment,
    getAllOrgRepos,
    getLatestCommitShaByBranch,
    findExistingPRByBranch,
    getRef,
    createRef,
    updateRef,
    getCommit,
    createCommit,
    getTree,
    createTree,
    getBlob,
    createBlob,
    createFixBranch
};