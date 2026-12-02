const { Probot, ProbotOctokit, Context } = require("probot");
const { updateChecksForVeracodeNotSupported } = require('../src/services/veracode-not-supported');
const privateKey = "privateKey";
const workflowCompletedPayload = require("./fixtures/workflow-completed.json");

describe("Update checks for Veracode Not Supported", () => {
  let initialContext = {}
  let context;
  let run = { "_id": "64d923000fa5564cbf2863ad", "run_id": 5848960062, "repository_owner": "GitHubVeracode", "repository_name": "example-javascript", "check_run_id": 15856766631, "check_run_type": "veracode-sast-pipeline-scan", "branch": "master", "__v": 0 };
  let output = { "annotations": [], "title": "Veracode Static Analysis", "summary": "<pre></pre>" };
  const host = "abc@veracode.com";

  beforeEach(async () => {
    context = Object.assign(initialContext,workflowCompletedPayload)
    context.octokit.checks = {
      update: jest.fn().mockImplementation(async () => { })
    };

  })

  describe('Update checks for Veracode Not Supported', () => {
    test('Update checks for Veracode Not Supported', async () => {
      await updateChecksForVeracodeNotSupported(run, context, output, host);
    })
  });
});