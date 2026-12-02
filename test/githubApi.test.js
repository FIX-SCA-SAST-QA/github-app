// githubApi.test.js
const {
    createFork,
    listWorkflowRunArtifacts,
    downloadArtifact,
    downloadJobLogsForWorkflowRun,
    getRepoDetails,
    enableIssueTab,
    getBranch,
    getChecks,
    addReactionToComment,
} = require('../src/services/github-client'); // Replace with actual path

describe('Octokit wrapper functions', () => {
    let octokit;

    beforeEach(() => {
        octokit = {
            rest: {
                repos: {
                    createFork: jest.fn(),
                },
                actions: {
                    listWorkflowRunArtifacts: jest.fn(),
                    downloadArtifact: jest.fn(),
                    downloadJobLogsForWorkflowRun: jest.fn(),
                },
                checks: {
                    get: jest.fn(),
                },
                reactions: {
                    createForIssueComment: jest.fn(),
                },
            },
            repos: {
                get: jest.fn(),
                update: jest.fn(),
                getBranch: jest.fn(),
            },
            checks: {
                get: jest.fn(),
            },
        };
    });

    test('createFork calls octokit.rest.repos.createFork with correct args', async () => {
        const args = { owner: 'foo', repo: 'bar', organization: 'org', name: 'new-fork', default_branch_only: true };
        await createFork(octokit, ...Object.values(args));
        expect(octokit.rest.repos.createFork).toHaveBeenCalledWith(args);
    });

    test('listWorkflowRunArtifacts calls octokit.rest.actions.listWorkflowRunArtifacts with correct args', async () => {
        const args = { owner: 'foo', repo: 'bar', run_id: 123 };
        await listWorkflowRunArtifacts(octokit, ...Object.values(args));
        expect(octokit.rest.actions.listWorkflowRunArtifacts).toHaveBeenCalledWith(args);
    });

    test('downloadArtifact calls octokit.rest.actions.downloadArtifact with correct args', async () => {
        const args = { owner: 'foo', repo: 'bar', artifact_id: 456, archive_format: 'zip' };
        await downloadArtifact(octokit, ...Object.values(args));
        expect(octokit.rest.actions.downloadArtifact).toHaveBeenCalledWith(args);
    });

    test('downloadJobLogsForWorkflowRun calls octokit.rest.actions.downloadJobLogsForWorkflowRun with correct args', async () => {
        const args = { owner: 'foo', repo: 'bar', job_id: 789 };
        await downloadJobLogsForWorkflowRun(octokit, ...Object.values(args));
        expect(octokit.rest.actions.downloadJobLogsForWorkflowRun).toHaveBeenCalledWith(args);
    });

    test('getRepoDetails calls octokit.repos.get with correct args', async () => {
        const args = { owner: 'foo', repo: 'bar' };
        await getRepoDetails(octokit, ...Object.values(args));
        expect(octokit.repos.get).toHaveBeenCalledWith(args);
    });

    test('enableIssueTab calls octokit.repos.update with correct args', async () => {
        const args = { owner: 'foo', repo: 'bar', has_issues: true };
        await enableIssueTab(octokit, ...Object.values(args));
        expect(octokit.repos.update).toHaveBeenCalledWith(args);
    });

    test('getBranch calls octokit.repos.getBranch with correct args', async () => {
        const args = { owner: 'foo', repo: 'bar', branch: 'main' };
        await getBranch(octokit, ...Object.values(args));
        expect(octokit.repos.getBranch).toHaveBeenCalledWith(args);
    });

    test('getChecks calls octokit.checks.get with correct args', async () => {
        const args = { owner: 'foo', repo: 'bar', check_run_id: 321 };
        await getChecks(octokit, ...Object.values(args));
        expect(octokit.checks.get).toHaveBeenCalledWith(expect.objectContaining(args));
    });

    test('addReactionToComment calls octokit.rest.reactions.createForIssueComment with correct args', async () => {
        const args = { owner: 'foo', repo: 'bar', comment_id: 123, emoji: 'eyes' };
        await addReactionToComment(octokit, args.owner, args.repo, args.comment_id, args.emoji);
        expect(octokit.rest.reactions.createForIssueComment).toHaveBeenCalledWith({
            owner: 'foo',
            repo: 'bar',
            comment_id: 123,
            content: 'eyes'
        });
    });
});
