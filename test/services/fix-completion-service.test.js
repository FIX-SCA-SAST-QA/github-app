jest.mock('../../src/services/fixRequestRepository', () => ({
    getFixRequest: jest.fn(),
    claimFixRequest: jest.fn(),
}));

jest.mock('../../src/services/service', () => ({
    getConfigByHost: jest.fn(),
}));

jest.mock('../../src/services/probotManager', () => ({
    getInstance: jest.fn(),
    getOrCreateInstance: jest.fn(),
}));

jest.mock('../../src/services/github-client', () => ({
    findExistingPRByBranch: jest.fn(),
    createFixBranch: jest.fn(),
    postComment: jest.fn(),
    createPullRequest: jest.fn(),
    getWorkflowRun: jest.fn(),
    getRef: jest.fn(),
    getCommit: jest.fn(),
    getTree: jest.fn(),
    getBlob: jest.fn(),
    createBlob: jest.fn(),
    createTree: jest.fn(),
    createCommit: jest.fn(),
    updateRef: jest.fn(),
}));

jest.mock('probot', () => ({
    Probot: jest.fn().mockImplementation(() => ({ auth: jest.fn().mockResolvedValue({}) })),
    ProbotOctokit: { defaults: jest.fn(() => class MockVeracodeOctokit {}) },
}));

jest.mock('../../src/utils/util', () => ({
    ...jest.requireActual('../../src/utils/util'),
    decryptSensitiveFields: jest.fn(),
}));

jest.mock('../../src/utils/logging', () => ({
    info: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
}));

const { handleFixCompletion } = require('../../src/services/fix-completion-service');
const { getFixRequest, claimFixRequest } = require('../../src/services/fixRequestRepository');
const githubClient = require('../../src/services/github-client');
const { createFixBranch } = githubClient;
const { getConfigByHost } = require('../../src/services/service');
const probotManager = require('../../src/services/probotManager');
const { Probot } = require('probot');
const { generatePrCreatedCommentBody } = require('../../src/utils/fix-for-sca-util');

const CORRELATION_ID = '3638845c-ded3-4e6b-8ff4-f59b27590027';
const FIX_WORKFLOW_RUN_ID = '37112999999';

const storedRequest = (overrides = {}) => ({
    correlation_id: CORRELATION_ID,
    installation_id: '123',
    repository: 'acme/widgets',
    ref_name: 'feature-branch',
    issue_number: '42',
    api_url: 'https://api.github.com',
    host: 'github.com',
    processed: false,
    ...overrides,
});

const callbackPayload = (overrides = {}) => ({
    correlation_id: CORRELATION_ID,
    workflow_run_id: FIX_WORKFLOW_RUN_ID,
    fix_job_id: 'job-1',
    status: 'COMPLETED',
    cumulative_patches: [],
    lib_upgrades: [],
    ...overrides,
});

const appConfig = (appId = '77') => ({ probotapp: { appId, privateKey: 'key', webhookSecret: 'secret' } });

const mockResponse = () => {
    const res = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

describe('handleFixCompletion callback IDs', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it.each([
        ['correlation_id', undefined, 'Missing correlation_id'],
        ['correlation_id', 'not-a-uuid', 'correlation_id must be valid UUID'],
        ['workflow_run_id', undefined, 'Missing workflow_run_id'],
        ['workflow_run_id', CORRELATION_ID, 'workflow_run_id must be numeric'],
    ])('rejects %s=%s without a lookup', async (name, value, message) => {
        const res = mockResponse();

        await handleFixCompletion(callbackPayload({ [name]: value }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ status: 400, message });
        expect(getFixRequest).not.toHaveBeenCalled();
    });
});

describe('handleFixCompletion claim', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        getFixRequest.mockResolvedValue(storedRequest());
        getConfigByHost.mockResolvedValue(appConfig());
    });

    it('claims the request before touching GitHub', async () => {
        claimFixRequest.mockResolvedValue(false);

        await handleFixCompletion(callbackPayload(), mockResponse());

        expect(claimFixRequest).toHaveBeenCalledWith(CORRELATION_ID);
        expect(createFixBranch).not.toHaveBeenCalled();
    });

    it('drops a callback that loses the claim to a concurrent delivery', async () => {
        claimFixRequest.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
        const loser = mockResponse();

        await handleFixCompletion(callbackPayload(), mockResponse());
        await handleFixCompletion(callbackPayload(), loser);

        expect(loser.status).toHaveBeenCalledWith(200);
        expect(loser.json).toHaveBeenCalledWith(expect.objectContaining({
            message: 'Callback already processed',
        }));
    });

    it('returns 500 without proceeding when the claim errors', async () => {
        claimFixRequest.mockRejectedValue(new Error('connection reset'));
        const res = mockResponse();

        await handleFixCompletion(callbackPayload(), res);

        expect(res.status).toHaveBeenCalledWith(500);
        expect(createFixBranch).not.toHaveBeenCalled();
    });
});

describe('handleFixCompletion GitHub host', () => {
    const GHE_HOST = 'ghe.acme.com';

    beforeEach(() => {
        jest.clearAllMocks();
        claimFixRequest.mockResolvedValue(true);
        probotManager.getInstance.mockReturnValue(undefined);
    });

    it('authenticates against the host stored with the fix request', async () => {
        getFixRequest.mockResolvedValue(storedRequest({ host: GHE_HOST, api_url: `https://${GHE_HOST}/api/v3` }));
        getConfigByHost.mockResolvedValue(appConfig());

        await handleFixCompletion(callbackPayload(), mockResponse());

        expect(getConfigByHost).toHaveBeenCalledWith(GHE_HOST);
        expect(Probot).toHaveBeenCalledWith(expect.objectContaining({
            appId: '77',
            baseUrl: `https://${GHE_HOST}/api/v3`,
            host: GHE_HOST,
            port: 443,
            Octokit: expect.any(Function),
        }));
        expect(Probot.mock.results[0].value.auth).toHaveBeenCalledWith('123');
    });

    it('does not cache its Probot, so the webhook route still loads handlers', async () => {
        getFixRequest.mockResolvedValue(storedRequest({ host: GHE_HOST }));
        getConfigByHost.mockResolvedValue(appConfig());

        await handleFixCompletion(callbackPayload(), mockResponse());

        expect(probotManager.getOrCreateInstance).not.toHaveBeenCalled();
    });

    it('reuses the webhook route instance when one exists', async () => {
        const existing = { auth: jest.fn().mockResolvedValue({}) };
        probotManager.getInstance.mockReturnValue(existing);
        getFixRequest.mockResolvedValue(storedRequest({ host: GHE_HOST }));
        getConfigByHost.mockResolvedValue(appConfig());

        await handleFixCompletion(callbackPayload(), mockResponse());

        expect(probotManager.getInstance).toHaveBeenCalledWith(GHE_HOST, '77');
        expect(Probot).not.toHaveBeenCalled();
        expect(existing.auth).toHaveBeenCalledWith('123');
    });

    it('returns 404 when the stored host has no GitHub App config', async () => {
        getFixRequest.mockResolvedValue(storedRequest({ host: GHE_HOST }));
        getConfigByHost.mockResolvedValue(null);
        const res = mockResponse();

        await handleFixCompletion(callbackPayload(), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            message: `Unknown GitHub host: ${GHE_HOST}`,
        }));
        expect(Probot).not.toHaveBeenCalled();
    });

    it('does not claim the request when the stored host has no GitHub App config', async () => {
        getFixRequest.mockResolvedValue(storedRequest({ host: GHE_HOST }));
        getConfigByHost.mockResolvedValue(null);

        await handleFixCompletion(callbackPayload(), mockResponse());

        expect(claimFixRequest).not.toHaveBeenCalled();
    });

    it('does not claim the request when the stored context is incomplete', async () => {
        getFixRequest.mockResolvedValue(storedRequest({ ref_name: null }));
        const res = mockResponse();

        await handleFixCompletion(callbackPayload(), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(claimFixRequest).not.toHaveBeenCalled();
    });
});

describe('handleFixCompletion existing fix PR', () => {
    const existingPr = { number: 7, html_url: 'https://github.com/acme/widgets/pull/7' };
    const patches = [{ file: 'pom.xml', changes: [{ action: 'replace', search: '1.0', replace: '2.0' }] }];

    beforeEach(() => {
        jest.clearAllMocks();
        getFixRequest.mockResolvedValue(storedRequest());
        claimFixRequest.mockResolvedValue(true);
        getConfigByHost.mockResolvedValue(appConfig());
        probotManager.getInstance.mockReturnValue(undefined);
    });

    const expectCommentedOnExistingPr = (res) => {
        expect(githubClient.postComment).toHaveBeenCalledTimes(1);
        expect(githubClient.postComment.mock.calls[0][4]).toBe(generatePrCreatedCommentBody(existingPr.html_url));
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ pull_request_url: existingPr.html_url }));
    };

    it('comments on the open PR without creating a branch, commit or PR', async () => {
        githubClient.findExistingPRByBranch.mockResolvedValue(existingPr);
        const res = mockResponse();

        await handleFixCompletion(callbackPayload({ cumulative_patches: patches }), res);

        expect(createFixBranch).not.toHaveBeenCalled();
        expect(githubClient.createCommit).not.toHaveBeenCalled();
        expect(githubClient.createPullRequest).not.toHaveBeenCalled();
        expectCommentedOnExistingPr(res);
    });

    it('reuses the PR when it appears after the lookup instead of reporting a failure', async () => {
        githubClient.findExistingPRByBranch.mockResolvedValueOnce(null).mockResolvedValueOnce(existingPr);
        githubClient.getRef.mockResolvedValue({ object: { sha: 'base' } });
        githubClient.getCommit.mockResolvedValue({ tree: { sha: 'tree' } });
        githubClient.getTree.mockResolvedValue({ tree: [{ path: 'pom.xml', type: 'blob', sha: 'blob', mode: '100644' }] });
        githubClient.getBlob.mockResolvedValue({ encoding: 'base64', content: Buffer.from('<v>1.0</v>').toString('base64') });
        githubClient.createBlob.mockResolvedValue({ sha: 'new-blob' });
        githubClient.createTree.mockResolvedValue({ sha: 'new-tree' });
        githubClient.createCommit.mockResolvedValue({ sha: 'new-commit' });
        githubClient.createPullRequest.mockRejectedValue(Object.assign(
            new Error('Validation Failed: {"resource":"PullRequest","code":"custom","message":"A pull request already exists for acme:scafix-x."}'),
            { status: 422 }
        ));
        const res = mockResponse();

        await handleFixCompletion(callbackPayload({ cumulative_patches: patches }), res);

        expectCommentedOnExistingPr(res);
    });
});

describe('handleFixCompletion PR comments', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        getFixRequest.mockResolvedValue(storedRequest());
        claimFixRequest.mockResolvedValue(true);
        getConfigByHost.mockResolvedValue(appConfig());
        probotManager.getInstance.mockReturnValue(undefined);
    });

    it('posts the no-fixes comment with the details report when the job failed', async () => {
        githubClient.getWorkflowRun.mockResolvedValue({ data: { html_url: 'https://github.com/acme/veracode/actions/runs/37112999999' } });
        const res = mockResponse();

        await handleFixCompletion(callbackPayload({
            status: 'FAILED',
            error: 'worker crashed',
            generated_report: { summary: {}, library_upgrades: [] },
        }), res);

        const body = githubClient.postComment.mock.calls[0][4];
        expect(githubClient.postComment).toHaveBeenCalledTimes(1);
        expect(body).toContain('No automated fixes were generated.');
        expect(body).toContain('Details Report');
        expect(body).toContain('View Workflow Run');
        expect(body).not.toContain('worker crashed');
        expect(res.status).toHaveBeenCalledWith(200);
    });

    it('links the fix workflow run once GitHub confirms it', async () => {
        const runUrl = 'https://github.com/acme/veracode/actions/runs/37112999999';
        githubClient.getWorkflowRun.mockResolvedValue({ data: { html_url: runUrl } });

        await handleFixCompletion(callbackPayload({ status: 'FAILED' }), mockResponse());

        expect(githubClient.getWorkflowRun).toHaveBeenCalledWith(expect.anything(), 'acme', expect.any(String), FIX_WORKFLOW_RUN_ID);
        expect(githubClient.postComment.mock.calls[0][4]).toContain(`(${runUrl})`);
    });

    it('links the Actions page when the fix workflow run cannot be confirmed', async () => {
        githubClient.getWorkflowRun.mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404 }));
        const res = mockResponse();

        await handleFixCompletion(callbackPayload({ status: 'FAILED' }), res);

        const body = githubClient.postComment.mock.calls[0][4];
        expect(body).toMatch(/\(https:\/\/github\.com\/acme\/[^/]+\/actions\)/);
        expect(body).not.toContain(FIX_WORKFLOW_RUN_ID);
        expect(res.status).toHaveBeenCalledWith(200);
    });

    it('posts nothing on the PR when applying the fix fails', async () => {
        githubClient.findExistingPRByBranch.mockResolvedValue(null);
        createFixBranch.mockRejectedValue(new Error('Resource not accessible by integration'));
        const res = mockResponse();

        await handleFixCompletion(callbackPayload({
            cumulative_patches: [{ file: 'pom.xml', changes: [{ action: 'replace', search: 'a', replace: 'b' }] }],
        }), res);

        expect(githubClient.postComment).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Fix processing failed' }));
    });
});
