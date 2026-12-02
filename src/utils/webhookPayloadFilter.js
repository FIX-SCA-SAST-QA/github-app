const logger = require('./logging');

/**
 * Filter GitHub webhook payload to retain only essential fields used by handlers
 * Removes large unused fields so garbage collection can reclaim memory after verification
 */
function filterWebhookPayload(payload) {
    if (!payload) {
        return payload;
    }

    try {
        const originalSize = JSON.stringify(payload).length / 1024;

        // Return filtered payload with ONLY fields actually used by handlers
        const filtered = {
            action: payload.action,
            deleted: payload.deleted,
            ref: payload.ref,
            after: payload.after,
            before: payload.before,
            number: payload.number,
            created: payload.created,
            forced: payload.forced,

            // Sender/actor fields (for analytics)
            sender: {
                id: payload.sender?.id,
                login: payload.sender?.login,
                type: payload.sender?.type
            },

            // Pusher fields (for push events)
            pusher: {
                name: payload.pusher?.name,
                email: payload.pusher?.email
            },

            // Repository fields (used by all handlers & analytics)
            repository: {
                id: payload.repository?.id,
                name: payload.repository?.name,
                language: payload.repository?.language,
                archived: payload.repository?.archived,
                full_name: payload.repository?.full_name,
                private: payload.repository?.private,
                default_branch: payload.repository?.default_branch,
                html_url: payload.repository?.html_url,
                created_at: payload.repository?.created_at,
                updated_at: payload.repository?.updated_at,
                pushed_at: payload.repository?.pushed_at,
                size: payload.repository?.size,
                forks_count: payload.repository?.forks_count,
                open_issues_count: payload.repository?.open_issues_count,
                fork: payload.repository?.fork,
                owner: {
                    id: payload.repository?.owner?.id,
                    login: payload.repository?.owner?.login,
                    type: payload.repository?.owner?.type
                }
            },

            // Organization fields (for analytics)
            organization: {
                id: payload.organization?.id,
                login: payload.organization?.login,
                type: payload.organization?.type,
                url: payload.organization?.url,
                html_url: payload.organization?.html_url
            },

            // Commits (for push events & analytics)
            commits: payload.commits,

            // Installation fields (used by workflow handlers)
            installation: {
                id: payload.installation?.id,
                app_id: payload.installation?.app_id,
                account: {
                    id: payload.installation?.account?.id,
                    login: payload.installation?.account?.login,
                    type: payload.installation?.account?.type
                },
                repository_selection: payload.installation?.repository_selection
            },

            // Workflow run fields
            workflow_run: {
                id: payload.workflow_run?.id,
                status: payload.workflow_run?.status,
                conclusion: payload.workflow_run?.conclusion,
                head_sha: payload.workflow_run?.head_sha,
                head_branch: payload.workflow_run?.head_branch,
                event: payload.workflow_run?.event,
                created_at: payload.workflow_run?.created_at,
                updated_at: payload.workflow_run?.updated_at,
                workflow_id: payload.workflow_run?.workflow_id,
                run_number: payload.workflow_run?.run_number,
                name: payload.workflow_run?.name,
                html_url: payload.workflow_run?.html_url,
                head_commit: payload.workflow_run?.head_commit
            },

            // Workflow fields
            workflow: {
                id: payload.workflow?.id,
                name: payload.workflow?.name
            },

            // Workflow job fields
            workflow_job: {
                id: payload.workflow_job?.id,
                status: payload.workflow_job?.status,
                conclusion: payload.workflow_job?.conclusion,
                name: payload.workflow_job?.name
            },

            // Pull request fields
            pull_request: {
                id: payload.pull_request?.id,
                number: payload.pull_request?.number,
                state: payload.pull_request?.state,
                merged: payload.pull_request?.merged,
                title: payload.pull_request?.title,
                created_at: payload.pull_request?.created_at,
                updated_at: payload.pull_request?.updated_at,
                closed_at: payload.pull_request?.closed_at,
                merged_at: payload.pull_request?.merged_at,
                commits: payload.pull_request?.commits,
                additions: payload.pull_request?.additions,
                deletions: payload.pull_request?.deletions,
                changed_files: payload.pull_request?.changed_files,
                head: {
                    sha: payload.pull_request?.head?.sha,
                    ref: payload.pull_request?.head?.ref
                },
                base: {
                    sha: payload.pull_request?.base?.sha,
                    ref: payload.pull_request?.base?.ref
                },
                user: {
                    login: payload.pull_request?.user?.login,
                    id: payload.pull_request?.user?.id
                }
            },

            // Issue fields
            issue: {
                number: payload.issue?.number,
                title: payload.issue?.title,
                body: payload.issue?.body,
                state: payload.issue?.state,
                locked: payload.issue?.locked,
                author_association: payload.issue?.author_association,
                created_at: payload.issue?.created_at,
                updated_at: payload.issue?.updated_at,
                closed_at: payload.issue?.closed_at,
                comments: payload.issue?.comments,
                labels: payload.issue?.labels,
                user: {
                    login: payload.issue?.user?.login,
                    id: payload.issue?.user?.id
                }
            },

            // Comment fields
            comment: {
                id: payload.comment?.id,
                body: payload.comment?.body
            },

            // Installation repositories (for installation events)
            repositories_added: payload.repositories_added,
            repositories_removed: payload.repositories_removed,

            // Check run fields
            check_run: {
                id: payload.check_run?.id,
                name: payload.check_run?.name,
                status: payload.check_run?.status,
                conclusion: payload.check_run?.conclusion,
                started_at: payload.check_run?.started_at,
                completed_at: payload.check_run?.completed_at,
                head_sha: payload.check_run?.head_sha
            }
        };

        const filteredSize = JSON.stringify(filtered).length / 1024;

        // Log for large payloads to track filtering effectiveness
        if (originalSize > 100) {
            logger.info(`[PAYLOAD FILTERED] Original: ${originalSize.toFixed(1)}KB → Filtered: ${filteredSize.toFixed(1)}KB`);
        }

        return filtered;
    } catch (err) {
        logger.error(`Error filtering webhook payload: ${err.message}`);
        return payload; // Return original if filtering fails
    }
}

module.exports = {
    filterWebhookPayload
};
