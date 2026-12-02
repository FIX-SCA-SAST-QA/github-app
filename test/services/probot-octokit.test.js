jest.mock('../../src/utils/logging', () => ({
    info: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
}));

const crypto = require('crypto');
const { Response } = require('node-fetch');
const { Probot, ProbotOctokit } = require('probot');
const logger = require('../../src/utils/logging');
const {
    createProbot,
    getVeracodeOctokit,
    withInstallationThrottle,
    MAX_SECONDARY_RATE_LIMIT_RETRIES,
    MAX_PRIMARY_RATE_LIMIT_RETRIES,
} = require('../../src/services/probot-octokit');

const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
});

function jsonResponse(url, status, body, headers = {}) {
    return new Response(JSON.stringify(body), {
        url,
        status,
        headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
    });
}

// Stands in for api.github.com: issues installation tokens and records every request.
function fakeGitHub(respond = (url) => jsonResponse(url, 200, {})) {
    const calls = [];
    const fetch = async (url, options) => {
        const { pathname } = new URL(url);
        calls.push({ method: options.method, pathname, at: Date.now() });
        if (pathname.endsWith('/access_tokens')) {
            return jsonResponse(url, 201, {
                token: 'installation-token',
                expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
            });
        }
        return respond(url, options);
    };
    return { fetch, calls };
}

function probotWith(Octokit, fetch, throttle = {}) {
    return new Probot({
        appId: 1,
        privateKey,
        logLevel: 'fatal',
        Octokit: Octokit.defaults({ request: { fetch }, throttle }),
    });
}

// Returns the context.octokit each installation's webhook handler receives.
async function webhookOctokits(probot, installationIds) {
    const octokits = {};
    probot.on('workflow_run', async (context) => {
        octokits[context.payload.installation.id] = context.octokit;
    });
    for (const id of installationIds) {
        await probot.receive({
            id: `delivery-${id}`,
            name: 'workflow_run',
            payload: { action: 'completed', installation: { id } },
        });
    }
    return octokits;
}

// Queues three check run updates for one installation, then times a single
// update for a second installation. The throttling plugin sends at most one
// write per second from each queue.
async function timeSecondInstallationUpdate(octokits, busyId, otherId) {
    const busy = [1, 2, 3].map((n) =>
        octokits[busyId].checks.update({ owner: 'busy-org', repo: 'repo', check_run_id: n, status: 'completed' })
    );
    await new Promise((resolve) => setTimeout(resolve, 100));

    const started = Date.now();
    await octokits[otherId].checks.update({ owner: 'other-org', repo: 'repo', check_run_id: 99, status: 'completed' });
    const elapsed = Date.now() - started;

    await Promise.all(busy);
    return elapsed;
}

describe('withInstallationThrottle', () => {
    it('keys the write queue by installation for webhook clients', () => {
        const options = withInstallationThrottle({ auth: { installationId: 123 }, throttle: {} });

        expect(options.throttle.id).toBe(123);
    });

    it('keeps the queue key Probot sets for probot.auth clients', () => {
        const options = withInstallationThrottle({ auth: { installationId: 123 }, throttle: { id: 456 } });

        expect(options.throttle.id).toBe(456);
    });

    it('leaves app-level clients without an installation key', () => {
        const options = withInstallationThrottle({ auth: { appId: 1 } });

        expect(options.throttle.id).toBeUndefined();
    });

    it('replaces Probot rate limit handlers and keeps other throttle options', () => {
        const probotHandler = jest.fn(() => true);
        const options = withInstallationThrottle({
            auth: { installationId: 123 },
            request: { timeout: 1000 },
            throttle: { enabled: true, connection: 'redis', onAbuseLimit: probotHandler, onRateLimit: probotHandler },
        });

        expect(options.request).toEqual({ timeout: 1000 });
        expect(options.throttle).toMatchObject({ enabled: true, connection: 'redis', onAbuseLimit: undefined });
        expect(options.throttle.onSecondaryRateLimit).not.toBe(probotHandler);
        expect(options.throttle.onRateLimit).not.toBe(probotHandler);
    });
});

describe('rate limit handlers', () => {
    const { onSecondaryRateLimit, onRateLimit } = withInstallationThrottle({}).throttle;
    const request = (retryCount) => ({
        method: 'PATCH',
        url: '/repos/{owner}/{repo}/check-runs/{check_run_id}',
        owner: 'acme',
        repo: 'app',
        request: { retryCount },
    });

    beforeEach(() => jest.clearAllMocks());

    it('retries a secondary rate limit until the retry cap', () => {
        expect(onSecondaryRateLimit(60, request(0))).toBe(true);
        expect(onSecondaryRateLimit(60, request(MAX_SECONDARY_RATE_LIMIT_RETRIES - 1))).toBe(true);
        expect(onSecondaryRateLimit(60, request(MAX_SECONDARY_RATE_LIMIT_RETRIES))).toBe(false);
    });

    it('retries a primary rate limit until the retry cap', () => {
        expect(onRateLimit(1800, request(0))).toBe(true);
        expect(onRateLimit(1800, request(MAX_PRIMARY_RATE_LIMIT_RETRIES))).toBe(false);
    });

    it('logs the request, repository and retry decision', () => {
        onSecondaryRateLimit(60, request(MAX_SECONDARY_RATE_LIMIT_RETRIES));

        expect(logger.warn).toHaveBeenCalledWith(
            '[octokit] Secondary rate limit hit with "PATCH /repos/{owner}/{repo}/check-runs/{check_run_id}" ' +
            'for acme/app - retryAfter: 60s, retryCount: 3, willRetry: false'
        );
    });
});

describe('createProbot', () => {
    it('builds Probot clients from the installation-keyed Octokit', () => {
        const probot = createProbot({ appId: 1, privateKey, logLevel: 'fatal' });

        expect(probot.state.Octokit.prototype).toBeInstanceOf(getVeracodeOctokit());
    });
});

describe('webhook client write queues', () => {
    jest.setTimeout(15000);

    it('does not hold one installation\'s writes behind another installation\'s', async () => {
        const { fetch } = fakeGitHub();
        const octokits = await webhookOctokits(probotWith(getVeracodeOctokit(), fetch), [9001, 9002]);

        const elapsed = await timeSecondInstallationUpdate(octokits, 9001, 9002);

        expect(elapsed).toBeLessThan(500);
    });

    it('stock ProbotOctokit holds every installation in one queue (the behaviour this fixes)', async () => {
        const { fetch } = fakeGitHub();
        const octokits = await webhookOctokits(probotWith(ProbotOctokit, fetch), [9011, 9012]);

        const elapsed = await timeSecondInstallationUpdate(octokits, 9011, 9012);

        expect(elapsed).toBeGreaterThanOrEqual(2500);
    });

    it('stops retrying a secondary rate limit after the retry cap', async () => {
        const { fetch, calls } = fakeGitHub((url) => jsonResponse(url, 403, {
            message: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.',
        }, { 'retry-after': '1' }));
        // retryAfterBaseValue turns the retry wait from seconds into milliseconds.
        const octokits = await webhookOctokits(probotWith(getVeracodeOctokit(), fetch, { retryAfterBaseValue: 1 }), [9021]);

        await expect(
            octokits[9021].checks.update({ owner: 'acme', repo: 'app', check_run_id: 1, status: 'completed' })
        ).rejects.toMatchObject({ status: 403 });

        expect(calls.filter((call) => call.method === 'PATCH')).toHaveLength(1 + MAX_SECONDARY_RATE_LIMIT_RETRIES);
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('willRetry: false'));
    });
});
