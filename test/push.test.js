const { Context } = require("probot");
const pushPayload = require("../test/fixtures/push.json");
const veracodeConfig = require("./fixtures/veracodeConfig.json");
const pushPayloadV2 = require("../test/fixtures/pushV2.json");
const { push } = require('../src/handlers/push');
const appConfig = require('../src/app-config');
const repoList = require("./fixtures/repoList.json");
const {triggerDispatchEvent} = require('../src/dispatch-event-services/dispatch-events')
const annotationObj = require('../src/utils/annotationValues');
const { Octokit } = require("@octokit/rest");

describe("Test cases for Push Event", () => {
  let initialContext = {}
  let token;
  var context ;
  const headers = { "x-github-enterprise-host": "abc@veracode.com" };
  beforeEach(async () => {
    token = 'secret42';
    context = Object.assign(initialContext,pushPayload)
    context.octokit = new Octokit();
    context.octokit.apps = {
      createInstallationAccessToken: jest.fn().mockImplementation(async () => ({ data: { token } }))
    };
  })

  describe('Execute scan on user\'s repo', () => {
    beforeEach(async () => {
      context.octokit.repos = {
        createDispatchEvent: jest.fn().mockImplementation(async () => { }),
        getContent: jest.fn().mockImplementation(async (params) => {
          if (params.path === appConfig().repoGroupConfigFile) {
            return Promise.resolve(repoList);
          } else if (params.path === appConfig().veracodeConfigFile) {
            return Promise.resolve(veracodeConfig);
          } else if (params.path === appConfig().veracodeConfigFile && params.repo === pushPayload.payload.repository.name) {
            return Promise.resolve(null);
          }
        })
      };
      context.octokit.rest.repos = {
        listLanguages : jest.fn().mockImplementation(async () => {
          return { status: 200, data : {"JavaScript": 99293} }
        })
      }
    })
    test('Scan executed sussefully on user\'s repo', async () => {
      await push(context, headers);
    })
  });

  describe('Event triggered on add-veracode-config branch', () => {

    beforeEach(async () => {
      pushPayload.payload.ref = "add-veracode-config";

      context.octokit.repos = {
        createDispatchEvent: jest.fn().mockImplementation(async () => { }),
        getContent: jest.fn().mockImplementation(async (params) => {
          if (params.path === appConfig().repoGroupConfigFile) {
            return Promise.resolve(repoList);
          } else if (params.path === appConfig().veracodeConfigFile) {
            return Promise.resolve(veracodeConfig);
          }
        })
      };
    })
    test('Scan should not trigger as branch name is add-veracode-config', async () => {
      await push(context, headers);
    })
  });

  describe('Event trigger on workflow repo', () => {
    beforeEach(async () => {
      pushPayload.payload.repository.name = appConfig().defaultOrganisationRepositoryName;
     
      context.octokit.repos = {
        createDispatchEvent: jest.fn().mockImplementation(async () => { }),
        getContent: jest.fn().mockImplementation(async (params) => {
          if (params.path === appConfig().repoGroupConfigFile) {
            return Promise.resolve(repoList);
          } else if (params.path === appConfig().veracodeConfigFile) {
            return Promise.resolve(veracodeConfig);
          }
        })
      };
    })
    test('Scan should not executed as event triggered on workflow repo', async () => {
      await push(context, headers);
    })
  });

  describe('Event triggered on deleted repo', () => {
    beforeEach(async () => {
      pushPayload.payload.deleted = true;
    });
    test('Scan not executed on deleted repo', async () => {
      await push(context, headers);
    })
  });

  describe('should not run the scan on user account', () => {
    beforeEach(async () => {
      pushPayload.payload.repository.owner.type = "User";
    });
    test('should not run the scan on user account', async () => {
      await push(context, headers);
    })
  });

  describe('Execute scan on source repo - Independent repo config', () => {
    beforeEach(async () => {
      context.octokit.repos = {
        createDispatchEvent: jest.fn().mockImplementation(async () => { }),
        getContent: jest.fn().mockImplementation(async (params) => {
          if (params.path === appConfig().repoGroupConfigFile) {
            return Promise.resolve(repoList);
          } else if (params.path === appConfig().veracodeConfigFile && params.repo === appConfig().defaultOrganisationRepositoryName) {
            return Promise.resolve(null);
          } else if (params.path === appConfig().veracodeConfigFile && params.repo === pushPayload.payload.repository.name) {
            return Promise.resolve(sourceRepoConfig);
          }
        })
      };
    })

    test('Execute scan on source repo - Independent repo config', async () => {
      await push(context, headers);
    })
  });

  describe('Scan execution failure scenario - veracode config file missing', () => {
    beforeEach(async () => {
      context.octokit.repos = {
        createDispatchEvent: jest.fn().mockImplementation(async () => { }),
        getContent: jest.fn().mockImplementation(async (params) => {
          if (params.path === appConfig().repoGroupConfigFile) {
            return Promise.resolve(repoList);
          } else if (params.path === appConfig().veracodeConfigFile && params.repo === appConfig().defaultOrganisationRepositoryName) {
            return Promise.resolve(null);
          } else if (params.path === appConfig().veracodeConfigFile && params.repo === pushPayload.payload.repository.name) {
            return Promise.resolve(null);
          }
        })
      };
    })

    test('Scan execution failure scenario - veracode config file missing', async () => {
      await push(context, headers);
    })
  });

  describe('trigger dispatch event data', () => {     
    it('should trigger dispatch event with correct payload', async () => {
      // Mock data
      const event = {
        sha: 'abc123',
        event_type: 'veracode-sast-pipeline-scan',
        break_build_invalid_policy: true,
        annotationObj: annotationObj(context, headers["x-github-enterprise-host"]),
        policy_name: 'Veracode Recommended Medium + SCA',
        enable_security_report: true,
        repository: 'repo',
        event_trigger: 'trigger',
      };
      const host = 'abc@veracode.com';
      const dispatchEventData = {
        context:  context,
        payload: { branch: 'main', sha: 'initial_sha', event_type: '', policy_name: '', enable_security_report: false },
      };
  
      // Call the function
      await triggerDispatchEvent(event, dispatchEventData, host);
    })
  })

  describe('trigger veracode not supported event', () => {     
    it('should trigger dispatch for veracode not supported event', async () => {
      await push(context, headers);
    })
  })
});