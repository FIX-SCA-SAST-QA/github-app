const logger = require('../../utils/logging');
const { updateCheck, getChecks } = require('../github-client');

const REQUEST_TIMEOUT = 45000;
const MAX_ATTEMPTS = 3;
const INITIAL_BACKOFF = 1000;
const MAX_BACKOFF = 10000;
const BACKOFF_MULTIPLIER = 2;
// How often to log while an update is still waiting to be sent, and how long to wait for it.
const PENDING_LOG_INTERVAL = 50000;
const MAX_PENDING_WAIT = 15 * 60 * 1000;
const REQUEST_PENDING = 'EREQUESTPENDING';
const STILL_PENDING = Symbol('still pending');

function withTimeout(promise, ms, description) {
    return Promise.race([
        promise,
        new Promise((_, reject) =>
            setTimeout(() => {
                const err = new Error(`${description} did not complete within ${ms}ms`);
                err.code = 'ETIMEDOUT';
                err.status = 408;
                reject(err);
            }, ms)
        )
    ]);
}

/**
 * Update the check run with exponential backoff retry strategy.
 *
 * A slow update is waited for, not sent again: Octokit queues writes before
 * sending them, so a slow update is usually still waiting its turn, and
 * sending it again would only add a duplicate write to the same queue.
 *
 * If the update request fails with a retryable error:
 * 1. Read the check run from GitHub.
 * 2. Check whether the update was already applied.
 * 3. Retry with exponential backoff (1s, 2s, 4s... max 10s).
 *
 * Retryable errors include timeouts, rate limits (429), and server errors (5xx).
 * Non-retryable errors (4xx) are thrown immediately.
 */
async function updateChecks(run, context, annotation = {}, conclusion, host) {
    const org = context.payload.repository.owner.login;
    const repo = run.repository_name;
    const checkRunId = run.check_run_id;
    const status = context.payload.workflow_run?.status;

    // GitHub expects conclusion only when status is completed.
    const finalConclusion =
        status === 'completed'
            ? conclusion || context.payload.workflow_run?.conclusion
            : undefined;

    const output = {
        annotations: Array.isArray(annotation.annotations)
            ? annotation.annotations
            : [],
        title: annotation.title || 'Veracode check result',
        summary: annotation.summary || ''
    };

    logger.info(
        `[${org}/${repo}] Updating check run ${checkRunId} - ` +
        `status: ${status}, ` +
        `conclusion: ${finalConclusion || 'none'}, ` +
        `annotations: ${output.annotations.length}, ` +
        `host: ${host}`
    );

    let lastError;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
            logger.info(
                `[${org}/${repo}] Update attempt ${attempt}/${MAX_ATTEMPTS} ` +
                `for check run ${checkRunId}`
            );

            const response = await waitForUpdate(
                updateCheck(
                    context.octokit,
                    org,
                    repo,
                    checkRunId,
                    status,
                    finalConclusion,
                    output,
                    REQUEST_TIMEOUT
                ),
                org,
                repo,
                checkRunId
            );

            logger.info(
                `[${org}/${repo}] Check run updated successfully - ` +
                `status: ${response?.status}, ` +
                `requestId: ${getRequestId(response)}`
            );

            return response;
        } catch (error) {
            lastError = error;

            if (error?.code === REQUEST_PENDING) {
                logger.error(
                    `[${org}/${repo}] Check run update still pending - ` +
                    `checkRunId: ${checkRunId}, ` +
                    `host: ${host}, ` +
                    `message: ${error.message}. Not sending it again; GitHub may still apply it.`
                );
                throw error;
            }

            logger.warn(
                `[${org}/${repo}] Check run update failed - ` +
                `attempt: ${attempt}/${MAX_ATTEMPTS}, ` +
                `status: ${error?.status || 'unknown'}, ` +
                `code: ${error?.code || 'unknown'}, ` +
                `requestId: ${getRequestId(error)}, ` +
                `message: ${error?.message}`
            );

            /*
             * Do not retry permanent errors such as invalid credentials,
             * missing permissions, missing check runs or invalid payloads.
             */
            if (!isRetryableError(error)) {
                throw error;
            }

            /*
             * The update may have reached GitHub even though the client
             * timed out or lost the response. Verify before retrying.
             */
            logger.info(
                `[${org}/${repo}] Verifying if check update was applied despite failed response...`
            );

            const updateApplied = await isCheckStateUpdated(
                context.octokit,
                org,
                repo,
                checkRunId,
                status,
                finalConclusion
            );

            if (updateApplied) {
                logger.info(
                    `[${org}/${repo}] Check run ${checkRunId} was already ` +
                    `updated despite the failed response`
                );

                return {
                    status: 200,
                    verifiedAfterFailure: true
                };
            }

            if (attempt === MAX_ATTEMPTS) {
                break;
            }

            const baseBackoff = Math.min(
                INITIAL_BACKOFF * Math.pow(BACKOFF_MULTIPLIER, attempt - 1),
                MAX_BACKOFF
            );
            const jitter = Math.random() * 1000;
            const backoffDelay = baseBackoff + jitter;
            logger.info(
                `[${org}/${repo}] Waiting ${backoffDelay.toFixed(0)}ms before retry attempt ${attempt + 1}/${MAX_ATTEMPTS} (base: ${baseBackoff}ms + jitter: ${jitter.toFixed(0)}ms)`
            );
            await sleep(backoffDelay);
        }
    }

    logger.error(
        `[${org}/${repo}] Check run update permanently failed - ` +
        `checkRunId: ${checkRunId}, ` +
        `host: ${host}, ` +
        `status: ${lastError?.status || 'unknown'}, ` +
        `code: ${lastError?.code || 'unknown'}, ` +
        `message: ${lastError?.message}`
    );

    throw lastError;
}

/**
 * Wait for one update request to settle, logging while it is still pending.
 *
 * Gives up waiting after MAX_PENDING_WAIT without cancelling the request,
 * and logs how the request ends if it settles later.
 */
async function waitForUpdate(request, org, repo, checkRunId) {
    const startedAt = Date.now();

    for (let waited = PENDING_LOG_INTERVAL; ; waited += PENDING_LOG_INTERVAL) {
        const result = await settledWithin(request, PENDING_LOG_INTERVAL);
        if (result !== STILL_PENDING) {
            return result;
        }

        if (waited >= MAX_PENDING_WAIT) {
            request.then(
                (response) => logger.warn(
                    `[${org}/${repo}] Check run ${checkRunId} update completed after ` +
                    `${Date.now() - startedAt}ms, after waiting had stopped - status: ${response?.status}`
                ),
                (error) => logger.error(
                    `[${org}/${repo}] Check run ${checkRunId} update failed after ` +
                    `${Date.now() - startedAt}ms, after waiting had stopped - ` +
                    `status: ${error?.status || 'unknown'}, message: ${error?.message}`
                )
            );

            const err = new Error(`updateCheck for check run ${checkRunId} was still pending after ${waited}ms`);
            err.code = REQUEST_PENDING;
            throw err;
        }

        logger.warn(
            `[${org}/${repo}] Check run ${checkRunId} update still pending after ${waited}ms - ` +
            `waiting for it rather than sending it again`
        );
    }
}

/**
 * Resolve with the promise's value, or with STILL_PENDING if it has not
 * settled within the given time. Rejections pass through.
 */
async function settledWithin(promise, ms) {
    let timer;
    const pending = new Promise((resolve) => {
        timer = setTimeout(() => resolve(STILL_PENDING), ms);
    });

    try {
        return await Promise.race([promise, pending]);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Read the check run after an uncertain update failure and verify
 * whether the requested state was applied.
 */
async function isCheckStateUpdated(
    octokit,
    org,
    repo,
    checkRunId,
    expectedStatus,
    expectedConclusion
) {
    try {
        logger.info(
            `[${org}/${repo}] Verifying check run ${checkRunId}`
        );

        const response = await withTimeout(
            getChecks(
                octokit,
                org,
                repo,
                checkRunId,
                REQUEST_TIMEOUT
            ),
            REQUEST_TIMEOUT + 5000,
            `getChecks for check run ${checkRunId}`
        );

        const currentCheck = response?.data;

        const statusMatches =
            !expectedStatus ||
            currentCheck?.status === expectedStatus;

        const conclusionMatches =
            !expectedConclusion ||
            currentCheck?.conclusion === expectedConclusion;

        logger.info(
            `[${org}/${repo}] Verification result - ` +
            `checkRunId: ${checkRunId}, ` +
            `status: ${currentCheck?.status || 'unknown'}, ` +
            `conclusion: ${currentCheck?.conclusion || 'none'}, ` +
            `requestId: ${getRequestId(response)}`
        );

        return statusMatches && conclusionMatches;
    } catch (error) {
        logger.warn(
            `[${org}/${repo}] Could not verify check run ${checkRunId} - ` +
            `status: ${error?.status || 'unknown'}, ` +
            `code: ${error?.code || 'unknown'}, ` +
            `requestId: ${getRequestId(error)}, ` +
            `message: ${error?.message}`
        );

        return false;
    }
}

function isRetryableError(error) {
    const retryableCodes = [
        'ABORT_ERR',
        'ETIMEDOUT',
        'ESOCKETTIMEDOUT',
        'ECONNABORTED',
        'ECONNRESET',
        'EPIPE',
        'EAI_AGAIN'
    ];

    const retryableStatuses = [
        408,
        429,
        500,
        502,
        503,
        504
    ];

    const code = error?.code || error?.cause?.code;
    const status = error?.status || error?.response?.status;
    const message = error?.message || '';

    return (
        retryableCodes.includes(code) ||
        retryableStatuses.includes(status) ||
        error?.name === 'AbortError' ||
        /timeout|timed out|aborted|socket hang up/i.test(message)
    );
}

function getRequestId(responseOrError) {
    return (
        responseOrError?.headers?.['x-github-request-id'] ||
        responseOrError?.response?.headers?.['x-github-request-id'] ||
        'unavailable'
    );
}

function sleep(milliseconds) {
    return new Promise(resolve => setTimeout(resolve, milliseconds));
}

module.exports = {
    updateChecks
};