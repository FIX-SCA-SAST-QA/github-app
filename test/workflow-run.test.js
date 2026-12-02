const { Probot, ProbotOctokit, Context } = require("probot");
const workflowCompletedPayload = require("./fixtures/workflow-completed.json");
const newWorkflowCompletedPayload = require("./fixtures/new-workflow-completed.json");
const { completedRun } = require('../src/handlers/workflow-run');
const privateKey = "privateKey";
const nock = require('nock');

describe("Workflow run handler test cases", () => {
  let initialContext = {}
  let context ;
  const headers = { "x-github-enterprise-host": "abc@veracode.com" };
  beforeEach(async () => {
  context = Object.assign(initialContext,workflowCompletedPayload)
    context.octokit.checks = {
      update: jest.fn().mockImplementation(async () => { })
    };
    context.octokit = {
      request: jest.fn().mockImplementation(async () => ({
        status: 200,
        url: "https://api.github.com/repos/accionslabsOrg/veracode/actions/runs/5830013895/artifacts",
        data: {
          total_count: 0,
          artifacts: []
        }
      }))
    };
  });

  describe('wrong run id', () => {
    beforeEach(async () => {
      workflowCompletedPayload.payload.workflow_run.id = undefined;
     context = Object.assign(initialContext,workflowCompletedPayload)
    });
    test('should update the scan status to success', async () => {
      await completedRun(context, headers);
    })
  });

  describe('with empty workflow run_id', () => {
      workflowCompletedPayload.payload.workflow_run.id = {};
     context = Object.assign(initialContext,workflowCompletedPayload)
      context.octokit.checks = {
        update: jest.fn().mockImplementation(async () => { })
      };
      context.octokit = {
        request: jest.fn().mockImplementation(async () => ({
          status: 200,
          url: "https://api.github.com/repos/accionslabsOrg/veracode/actions/runs/5830013895/artifacts",
          data: {
            total_count: 0,
            artifacts: [
              {
                id: 1021198774,
                node_id: "MDg6QXJ0aWZhY3QxMDIxMTk4Nzc0",
                name: "veracode-artifact",
                size_in_bytes: 1235,
                url: "https://api.github.com/repos/accionslabsOrg2/veracode/actions/artifacts/1021198774",
                archive_download_url: "https://api.github.com/repos/accionslabsOrg2/veracode/actions/artifacts/1021198774/zip",
                expired: false,
                created_at: "2023-11-01T09:16:09Z",
                updated_at: "2023-11-01T09:16:10Z",
                expires_at: "2024-01-30T09:15:30Z",
                workflow_run: {
                  id: 6717846581,
                  repository_id: 712287017,
                  head_repository_id: 712287017,
                  head_branch: "main",
                  head_sha: "83cb8cdf1afa37cbde31ec2190f1b042a0330693",
                },
              },
              {
                id: 1021198777,
                node_id: "MDg6QXJ0aWZhY3QxMDIxMTk4Nzc3",
                name: "workflow-metadata",
                size_in_bytes: 128,
                url: "https://api.github.com/repos/accionslabsOrg2/veracode/actions/artifacts/1021198777",
                archive_download_url: "https://api.github.com/repos/accionslabsOrg2/veracode/actions/artifacts/1021198777/zip",
                expired: false,
                created_at: "2023-11-01T09:16:09Z",
                updated_at: "2023-11-01T09:16:10Z",
                expires_at: "2024-01-30T09:15:15Z",
                workflow_run: {
                  id: 6717846581,
                  repository_id: 712287017,
                  head_repository_id: 712287017,
                  head_branch: "main",
                  head_sha: "83cb8cdf1afa37cbde31ec2190f1b042a0330693",
                },
              },
            ]
          }
        }))
      };
  });
});
