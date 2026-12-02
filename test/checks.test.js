const { Probot, ProbotOctokit, Context } = require("probot");
const { updateChecks } = require('../src/services/check-services/checks');
const privateKey = "privateKey";
const workflowCompletedPayload = require("./fixtures/workflow-completed.json");

describe("Update workflow status on workflow completed", () => {
  let initialContext = {}
  let context;
  let run = { "_id": "64d923000fa5564cbf2863ad", "run_id": 5848960062, "repository_owner": "GitHubVeracode", "repository_name": "example-javascript", "check_run_id": 15856766631, "check_run_type": "veracode-sast-pipeline-scan", "branch": "master", "__v": 0 };
  let output = { "annotations": [], "title": "Veracode Static Analysis", "summary": "<pre></pre>" };
  let host = "abc@veracode.com"

  beforeEach(async () => {
    context = Object.assign(initialContext,workflowCompletedPayload)
    context.octokit.checks = {
      update: jest.fn().mockImplementation(async () => { })
    };

  })

  describe('Update workflow status on workflow completed', () => {
    test('Update workflow status on workflow completed', async () => {
      await updateChecks(run, context, output, host);
    })
  });
});

describe("updateChecks retries", () => {
  const PENDING_LOG_INTERVAL = 50000;
  const MAX_PENDING_WAIT = 15 * 60 * 1000;
  const run = { repository_name: "app", check_run_id: 42 };
  const output = { annotations: [], title: "Veracode Static Analysis", summary: "<pre></pre>" };
  const host = "github.com";
  let logger;

  const httpError = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
  const checkRun = (status, conclusion) => ({ status: 200, data: { status, conclusion } });

  function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  function contextWith(update, get = jest.fn()) {
    return {
      payload: {
        repository: { owner: { login: "acme" } },
        workflow_run: { status: "completed", conclusion: "success" }
      },
      octokit: { checks: { update, get } }
    };
  }

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Math, "random").mockReturnValue(0);
    logger = require("../src/utils/logging");
    jest.spyOn(logger, "info").mockImplementation(() => {});
    jest.spyOn(logger, "warn").mockImplementation(() => {});
    jest.spyOn(logger, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test("waits for a slow update instead of sending it again", async () => {
    const response = deferred();
    const update = jest.fn().mockReturnValue(response.promise);
    const get = jest.fn();

    const result = updateChecks(run, contextWith(update, get), output, "success", host);
    await jest.advanceTimersByTimeAsync(PENDING_LOG_INTERVAL * 3);
    response.resolve({ status: 200 });

    await expect(result).resolves.toEqual({ status: 200 });
    expect(update).toHaveBeenCalledTimes(1);
    expect(get).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("update still pending after 150000ms"));
  });

  test("stops waiting for an update that is still pending without sending it again", async () => {
    const response = deferred();
    const update = jest.fn().mockReturnValue(response.promise);
    const get = jest.fn();

    const result = updateChecks(run, contextWith(update, get), output, "success", host);
    const rejected = expect(result).rejects.toMatchObject({ code: "EREQUESTPENDING" });
    await jest.advanceTimersByTimeAsync(MAX_PENDING_WAIT);
    await rejected;

    expect(update).toHaveBeenCalledTimes(1);
    expect(get).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("Check run update still pending"));

    response.resolve({ status: 200 });
    await jest.advanceTimersByTimeAsync(0);

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("after waiting had stopped - status: 200"));
  });

  test("retries a server error once the check run shows the update was not applied", async () => {
    const update = jest.fn()
      .mockRejectedValueOnce(httpError(502))
      .mockResolvedValueOnce({ status: 200 });
    const get = jest.fn().mockResolvedValue(checkRun("queued", null));

    const result = updateChecks(run, contextWith(update, get), output, "success", host);
    await jest.advanceTimersByTimeAsync(1000);

    await expect(result).resolves.toEqual({ status: 200 });
    expect(update).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledTimes(1);
  });

  test("does not retry when the check run shows the failed update was applied", async () => {
    const update = jest.fn().mockRejectedValue(httpError(500));
    const get = jest.fn().mockResolvedValue(checkRun("completed", "success"));

    const result = await updateChecks(run, contextWith(update, get), output, "success", host);

    expect(result).toEqual({ status: 200, verifiedAfterFailure: true });
    expect(update).toHaveBeenCalledTimes(1);
  });

  test("does not retry a permanent error", async () => {
    const update = jest.fn().mockRejectedValue(httpError(422));
    const get = jest.fn();

    await expect(updateChecks(run, contextWith(update, get), output, "success", host)).rejects.toMatchObject({ status: 422 });

    expect(update).toHaveBeenCalledTimes(1);
    expect(get).not.toHaveBeenCalled();
  });

  test("gives up after three failed attempts", async () => {
    const update = jest.fn().mockRejectedValue(httpError(503));
    const get = jest.fn().mockResolvedValue(checkRun("queued", null));

    const result = updateChecks(run, contextWith(update, get), output, "success", host);
    const rejected = expect(result).rejects.toMatchObject({ status: 503 });
    await jest.advanceTimersByTimeAsync(1000 + 2000);
    await rejected;

    expect(update).toHaveBeenCalledTimes(3);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("Check run update permanently failed"));
  });
});