const { Context } = require("probot");
const { Octokit } = require("@octokit/rest");
const workflowCompletedPayload = require("./fixtures/workflow-completed.json");
const newWorkflowCompletedPayload = require("./fixtures/workflow-completedV2.json")
const { updateChecksForCompletedSastScan } = require('../src/services/check-services/update-checks-with-artifact');
const { updateChecksForCompletedSCAScan } = require('../src/services/completed-sca-scan');
const { updateChecksForCompletedPipelineScan } = require('../src/services/completed-pipeline-scan');
const { updateChecksForCompletedPolicyScan } = require('../src/services/completed-policy-scan');
const { updateChecksForCompletedIACScan } = require('../src/services/completed-iac-scan');
const { updateChecksForCompletedLocalCompilation } = require('../src/services/completed-local-compilation');
const appConfig = require('../src/app-config');
const veracodeConfig = require("./fixtures/veracodeConfig.json");

jest.mock('adm-zip', () => {
  const actual = jest.requireActual('adm-zip');
  return jest.fn().mockImplementation(() => ({
    ...actual,
    // writeZip: jest.fn(),
    // updateFile: jest.fn(),
    extractAllTo: jest.fn()
  }))
});

describe("Workflow run handler test cases", () => {
  let initialContext = {}
  let context;
  let newContext;
  let run;
  let artifacts;
  let scanConfig;
  let token;
  let host = "abc@veracode.com"
 
  context = Object.assign(initialContext,workflowCompletedPayload)
  context.octokit = new Octokit();
  beforeEach(async () => {
    token = 'secret42';
    run = { "check_run_type": "veracode-sca-scan", "repository_name": "example-javascript", "check_run_id": 17192740340, "branch": "master" };
    scanConfig = { "artifactName": "Veracode Agent Based SCA Results", "findingFileName": null, "resultsUrlFileName": null, "title": "Veracode Software Composition Analysis" };
    artifacts = { "total_count": 2, "artifacts": [{ "id": 950399792, "node_id": "MDg6QXJ0aWZhY3Q5NTAzOTk3OTI=", "name": "Veracode Agent Based SCA Results", "size_in_bytes": 36169, "url": "https://api.github.com/repos/GitHubVeracode/github-actions-integration/actions/artifacts/950399792", "archive_download_url": "https://api.github.com/repos/GitHubVeracode/github-actions-integration/actions/artifacts/950399792/zip", "expired": false, "created_at": "2023-09-27T19:13:24Z", "updated_at": "2023-09-27T19:13:25Z", "expires_at": "2023-12-26T19:13:21Z", "workflow_run": { "id": 6330407230, "repository_id": 697280669, "head_repository_id": 697280669, "head_branch": "main", "head_sha": "b62485ec0435f48589e3e8b757e9a1262ccb9eea" } }, { "id": 950399797, "node_id": "MDg6QXJ0aWZhY3Q5NTAzOTk3OTc=", "name": "workflow-metadata", "size_in_bytes": 118, "url": "https://api.github.com/repos/GitHubVeracode/github-actions-integration/actions/artifacts/950399797", "archive_download_url": "https://api.github.com/repos/GitHubVeracode/github-actions-integration/actions/artifacts/950399797/zip", "expired": false, "created_at": "2023-09-27T19:13:24Z", "updated_at": "2023-09-27T19:13:25Z", "expires_at": "2023-12-26T19:12:46Z", "workflow_run": { "id": 6330407230, "repository_id": 697280669, "head_repository_id": 697280669, "head_branch": "main", "head_sha": "b62485ec0435f48589e3e8b757e9a1262ccb9eea" } }] }
    context.octokit.rest.actions = {
      downloadArtifact: jest.fn().mockImplementation(async () => ({
        status: 202,
        data: JSON.stringify({ "status": 200, "url": "https://pipelinesghubeus13.actions.githubusercontent.com/7wmC9CmpdVaSFLQcUDlc1XCTLAcZ5QbKnFvQVe050HOszjJfwD/_apis/pipelines/1/runs/5/signedartifactscontent?artifactName=policy-flaws&urlExpires=2023-10-03T04%3A53%3A40.1204424Z&urlSigningMethod=HMACV2&urlSignature=KJRV2OnYoCxyUz7wXRv%2BK%2FxENiDVb3eKQZUX1V%2F6adM%3D", "headers": { "activityid": "24ee4ddf-6bc5-4598-83dc-d88710b90b3f", "cache-control": "no-store,no-cache", "connection": "close", "content-disposition": "attachment; filename=policy-flaws.zip; filename*=UTF-8''policy-flaws.zip", "content-type": "application/zip", "date": "Tue, 03 Oct 2023 04:52:40 GMT", "pragma": "no-cache", "server": "Kestrel", "strict-transport-security": "max-age=2592000", "transfer-encoding": "chunked", "x-tfs-processid": "5c07cb08-7d97-4749-850d-091d7cf65831", "x-tfs-session": "24ee4ddf-6bc5-4598-83dc-d88710b90b3f", "x-vss-e2eid": "24ee4ddf-6bc5-4598-83dc-d88710b90b3f", "x-vss-senderdeploymentid": "f7faf8cf-7ae4-3f62-0792-ce64b15bce23" }, "data": {} })
      }))
    };
    context.octokit.checks = {
      update: jest.fn().mockImplementation(async () => { })
    }
    context.octokit.repos = {
      getContent: jest.fn().mockImplementation(async (params) => {
        if (params.path === appConfig().repoGroupConfigFile) {
          return Promise.resolve(repoList);
        } else if (params.path === appConfig().veracodeConfigFile) {
          return Promise.resolve(veracodeConfig);
        }
      })
    };
    context.octokit.apps = {
      createInstallationAccessToken: jest.fn().mockImplementation(async () => ({ data: { token } }))
    };
  });

  describe('update checks for completed IAC scan', () => {
    beforeEach(() => {
     newContext = Object.assign(initialContext,newWorkflowCompletedPayload)
      newContext.octokit = new Octokit();
      newContext.octokit.rest.actions = {
        downloadArtifact: jest.fn().mockImplementation(async () => ({
          status: 202,
          data: JSON.stringify({ "status": 200, "url": "https://pipelinesghubeus13.actions.githubusercontent.com/7wmC9CmpdVaSFLQcUDlc1XCTLAcZ5QbKnFvQVe050HOszjJfwD/_apis/pipelines/1/runs/5/signedartifactscontent?artifactName=policy-flaws&urlExpires=2023-10-03T04%3A53%3A40.1204424Z&urlSigningMethod=HMACV2&urlSignature=KJRV2OnYoCxyUz7wXRv%2BK%2FxENiDVb3eKQZUX1V%2F6adM%3D", "headers": { "activityid": "24ee4ddf-6bc5-4598-83dc-d88710b90b3f", "cache-control": "no-store,no-cache", "connection": "close", "content-disposition": "attachment; filename=policy-flaws.zip; filename*=UTF-8''policy-flaws.zip", "content-type": "application/zip", "date": "Tue, 03 Oct 2023 04:52:40 GMT", "pragma": "no-cache", "server": "Kestrel", "strict-transport-security": "max-age=2592000", "transfer-encoding": "chunked", "x-tfs-processid": "5c07cb08-7d97-4749-850d-091d7cf65831", "x-tfs-session": "24ee4ddf-6bc5-4598-83dc-d88710b90b3f", "x-vss-e2eid": "24ee4ddf-6bc5-4598-83dc-d88710b90b3f", "x-vss-senderdeploymentid": "f7faf8cf-7ae4-3f62-0792-ce64b15bce23" }, "data": {} })
        }))
      };
      newContext.octokit.checks = {
        update: jest.fn().mockImplementation(async () => { })
      }
      newContext.octokit.repos = {
        getContent: jest.fn().mockImplementation(async (params) => {
          if (params.path === appConfig().repoGroupConfigFile) {
            return Promise.resolve(repoList);
          } else if (params.path === appConfig().veracodeConfigFile) {
            return Promise.resolve(veracodeConfig);
          }
        })
      };
      newContext.octokit.apps = {
        createInstallationAccessToken: jest.fn().mockImplementation(async () => ({ data: { token } }))
      };
    })   
    test('IAC scan check updated successfully', async () => {
      await updateChecksForCompletedIACScan(run, newContext, artifacts, host);
    })
  });

  describe("update Checks For Completed Sast Scan", () => {
    test('Check run updated successfully', async () => {
      await updateChecksForCompletedSastScan(run, context, scanConfig, artifacts, host);
    })
  });

  describe('test findingFileName and resultsUrlFileName', () => {
    beforeEach(async () => {
      scanConfig = { "artifactName": "Veracode Agent Based SCA Results", "findingFileName": "test", "resultsUrlFileName": "test", "title": "Veracode Software Composition Analysis" };
    });
    test('findingFileName and resultsUrlFileName test', async () => {
      await updateChecksForCompletedSastScan(run, context, scanConfig, artifacts, host);
    })
  });

  describe('test findingFileName and resultsUrlFileName', () => {
    beforeEach(async () => {
      run = { "check_run_type": "veracode-sast-policy-scan", "repository_name": "example-javascript", "check_run_id": 17192740340, "branch": "master" };
      scanConfig = { "artifactName": "Veracode Agent Based SCA Results", "findingFileName": "test", "resultsUrlFileName": "test", "title": "Veracode Software Composition Analysis" };
    });
    test('findingFileName and resultsUrlFileName test', async () => {
      await updateChecksForCompletedSastScan(run, context, scanConfig, artifacts, host);
    })
  });

  describe('test findingFileName and resultsUrlFileName', () => {
    beforeEach(async () => {
      run = { "check_run_type": "veracode-iac-secrets-scan", "repository_name": "example-javascript", "check_run_id": 17192740340, "branch": "master" };
      scanConfig = { "artifactName": "Veracode Agent Based SCA Results", "findingFileName": "test", "resultsUrlFileName": "test", "title": "Veracode Software Composition Analysis" };
    });
    test('findingFileName and resultsUrlFileName test', async () => {
      await updateChecksForCompletedSastScan(run, context, scanConfig, artifacts, host);
    })
  });

  describe('update checks for completed SCA scan', () => {
    beforeEach(async () => {
      artifacts.artifacts[0].name = 'Veracode Agent Based SCA Results_test';
    });
    test('SCA scan check updated successfully', async () => {
      await updateChecksForCompletedSCAScan(run, context, artifacts, host);
    })
  });

  describe('update checks for completed pipeline scan', () => {
    test('pipeline scan check updated successfully', async () => {
      await updateChecksForCompletedPipelineScan(run, context, artifacts, host);
    })
  });

  describe('update checks for completed policy scan', () => {
    test('policy scan check updated successfully', async () => {
      await updateChecksForCompletedPolicyScan(run, context, artifacts, host);
    })
  });

  describe('update checks for completed IAC scan', () => {
    test('IAC scan check updated successfully', async () => {
      await updateChecksForCompletedIACScan(run, context, artifacts, host);
    })
  });

  describe('update checks for completed local compilation', () => {
    beforeEach(async () => {
      run = { "check_run_type": "veracode-local-compilation-veracode-sast-pipeline-scan", "repository_name": "example-javascript", "check_run_id": 17192740340, "branch": "master" };
    });
    test('Local compilation check updated successfully', async () => {
      await updateChecksForCompletedLocalCompilation(run, context, artifacts, host);
    })
  });

  describe('update checks for completed local compilation', () => {
    beforeEach(async () => {
      run = { "check_run_type": "veracode-sca-scan", "repository_name": "example-javascript", "check_run_id": 17192740340, "branch": "master" };
    });
    test('Local compilation check updated successfully', async () => {
      await updateChecksForCompletedLocalCompilation(run, context, artifacts, host);
    })
  });

  describe('SCA auto-detection of results file format', () => {
    beforeEach(() => {
      run = { "check_run_type": "veracode-sca-scan", "repository_name": "example-javascript", "check_run_id": 17192740340, "branch": "master" };
    });

    test('Auto-detect with resultsUrlFileName=null (SCA scan)', async () => {
      scanConfig = {
        "artifactName": "Veracode Agent Based SCA Results",
        "findingFileName": null,
        "resultsUrlFileName": null,
        "title": "Veracode Software Composition Analysis",
        "getAnnotations": function() { return []; }
      };
      await updateChecksForCompletedSastScan(run, context, scanConfig, artifacts, host);
      expect(context.octokit.checks.update).toHaveBeenCalled();
    });

    test('Backwards compatibility with explicit resultsUrlFileName', async () => {
      scanConfig = {
        "artifactName": "Veracode Agent Based SCA Results",
        "findingFileName": null,
        "resultsUrlFileName": "scaResults.json",
        "title": "Veracode Software Composition Analysis",
        "getAnnotations": function() { return []; }
      };
      await updateChecksForCompletedSastScan(run, context, scanConfig, artifacts, host);
      expect(context.octokit.checks.update).toHaveBeenCalled();
    });

    test('updateChecksForCompletedSCAScan calls with null resultsUrlFileName', async () => {
      await updateChecksForCompletedSCAScan(run, context, artifacts, host);
      expect(context.octokit.checks.update).toHaveBeenCalled();
    });
  });
});