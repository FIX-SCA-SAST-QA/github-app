const { Probot, ProbotOctokit } = require('probot');
const logger = require('../utils/logging');

/*
 * Probot's default rate limit handlers retry every request indefinitely.
 * These caps bound how many times one request is retried after GitHub
 * rate limits it; the wait before each retry still follows GitHub's reset
 * or retry-after time.
 */
const MAX_SECONDARY_RATE_LIMIT_RETRIES = 3;
const MAX_PRIMARY_RATE_LIMIT_RETRIES = 1;

let veracodeOctokit;

function rateLimitHandler(kind, maxRetries) {
    return (retryAfter, options) => {
        const retryCount = options?.request?.retryCount ?? 0;
        const willRetry = retryCount < maxRetries;
        const target = options?.owner && options?.repo ? ` for ${options.owner}/${options.repo}` : '';

        logger.warn(
            `[octokit] ${kind} hit with "${options?.method} ${options?.url}"${target} - ` +
            `retryAfter: ${retryAfter}s, ` +
            `retryCount: ${retryCount}, ` +
            `willRetry: ${willRetry}`
        );

        return willRetry;
    };
}

/**
 * Octokit options for every client Probot creates.
 *
 * Probot keys the throttling plugin's write queue by installation for
 * clients from `probot.auth(installationId)`, but octokit-auth-probot
 * builds webhook `context.octokit` clients without that key. Every
 * webhook client in the process then shares one queue that sends one
 * write per second for all installations. Keying the queue by
 * installation gives each installation its own queue.
 */
function withInstallationThrottle(instanceOptions = {}) {
    const installationId = instanceOptions.auth?.installationId;

    const throttle = {
        ...instanceOptions.throttle,
        // Probot 12 sets the deprecated onAbuseLimit handler, which the
        // throttling plugin uses in preference to onSecondaryRateLimit.
        onAbuseLimit: undefined,
        onSecondaryRateLimit: rateLimitHandler('Secondary rate limit', MAX_SECONDARY_RATE_LIMIT_RETRIES),
        onRateLimit: rateLimitHandler('Rate limit', MAX_PRIMARY_RATE_LIMIT_RETRIES),
    };

    if (installationId && throttle.id === undefined) {
        throttle.id = installationId;
    }

    return { ...instanceOptions, throttle };
}

function getVeracodeOctokit() {
    if (!veracodeOctokit) {
        veracodeOctokit = ProbotOctokit.defaults(withInstallationThrottle);
    }
    return veracodeOctokit;
}

function createProbot(probotOptions) {
    return new Probot({ ...probotOptions, Octokit: getVeracodeOctokit() });
}

module.exports = {
    createProbot,
    getVeracodeOctokit,
    withInstallationThrottle,
    MAX_SECONDARY_RATE_LIMIT_RETRIES,
    MAX_PRIMARY_RATE_LIMIT_RETRIES,
};
