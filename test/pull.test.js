const { Probot, ProbotOctokit, Context } = require("probot");
const pullPayload = require("./fixtures/pull");
const { pull } = require('../src/handlers/pull');
const privateKey = "privateKey";
const appConfig = require('../src/app-config');
const veracodeConfig = require("./fixtures/veracodeConfig.json");
const veracodeConfigV2 = require("./fixtures/veracodeConfigV2.json");
const sourceRepoConfig = require("./fixtures/sourceRepoConfig.json");
const repoList = require("./fixtures/repoList.json");
const repoListErr = require("./fixtures/repoListErr.json");

describe("Test cases for Pull Event", () => {
  let initialContext = {}
  let token;
  var context ;
  const headers = { "x-github-enterprise-host": "abc@veracode.com" };
  beforeEach(async () => {
    token = 'secret42';
   context = Object.assign(initialContext,pullPayload)
    context.octokit.apps = {
      createInstallationAccessToken: jest.fn().mockImplementation(async () => ({ data: { token } }))
    };
  })

  describe('Execute scan on source repo - Independent repo config', () => {
    beforeEach(async () => {
      context.octokit.repos = {
        createDispatchEvent: jest.fn().mockImplementation(async () => { }),
        getContent: jest.fn().mockImplementation(async (params) => {
          if (params.path === appConfig().repoGroupConfigFile) {
            return Promise.resolve(repoList);
          } else if (params.path === appConfig().veracodeConfigFile && params.repo === appConfig().defaultOrganisationRepositoryName) {
            return Promise.resolve(null);
          } else if (params.path === appConfig().veracodeConfigFile && params.repo === pullPayload.payload.repository.name) {
            return Promise.resolve(sourceRepoConfig);
          }
        })
      };
    })

    test('Execute scan on source repo - Independent repo config', async () => {
      await pull(context, headers);
    })
  });

  describe('Execute scan on veracode repo', () => {
    beforeEach(async () => {
      context.octokit.repos = {
        createDispatchEvent: jest.fn().mockImplementation(async () => { }),
        getContent: jest.fn().mockImplementation(async (params) => {
          if (params.path === appConfig().repoGroupConfigFile) {
            return Promise.resolve(repoList);
          } else if (params.path === appConfig().veracodeConfigFile && params.repo === appConfig().defaultOrganisationRepositoryName) {
            return Promise.resolve(veracodeConfig);
          } else if (params.path === appConfig().veracodeConfigFile && params.repo === pullPayload.payload.repository.name) {
            return Promise.resolve(null);
          }
        })
      };
    })
    test('Scan executed sussefully on veracode repo', async () => {
      await pull(context, headers);
    })
  });

  describe('Execute scan on open PR veracode repo', () => {
    beforeEach(async () => {
      context.octokit.repos = {
        createDispatchEvent: jest.fn().mockImplementation(async () => { }),
        getContent: jest.fn().mockImplementation(async (params) => {
          if (params.path === appConfig().repoGroupConfigFile) {
            return Promise.resolve(repoList);
          } else if (params.path === appConfig().veracodeConfigFile && params.repo === appConfig().defaultOrganisationRepositoryName) {
            return Promise.resolve(veracodeConfigV2);
          } else if (params.path === appConfig().veracodeConfigFile && params.repo === pullPayload.payload.repository.name) {
            return Promise.resolve(null);
          }
        })
      };
    })
    test('Scan executed sussefully on Open PR veracode repo', async () => {
      await pull(context, headers);
    })
  });

  describe('Event triggered on add-veracode-config branch', () => {
    beforeEach(async () => {
      pullPayload.payload.pull_request.head.ref = "add-veracode-config";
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
      await pull(context, headers);
    })
  });


  describe('Event trigger on workflow repo', () => {
    beforeEach(async () => {
      pullPayload.payload.repository.name = appConfig().defaultOrganisationRepositoryName;
      context.octokit.repos = {
        createDispatchEvent: jest.fn().mockImplementation(async () => { }),
        getContent: jest.fn().mockImplementation(async (params) => {
          if (params.path === appConfig().repoGroupConfigFile) {
            return Promise.resolve(repoListErr);
          } else if (params.path === appConfig().veracodeConfigFile) {
            return Promise.resolve(veracodeConfig);
          }
        })
      };
    })
    test('Scan should not executed as event triggered on workflow repo', async () => {
      await pull(context, headers);
    })
  });

  describe('Event triggered on deleted repo', () => {
    beforeEach(async () => {
      pullPayload.payload.deleted = true;
    });
    test('Scan not executed on deleted repo', async () => {
      await pull(context, headers);
    })
  });

  describe('should not run the scan on user account', () => {
    beforeEach(async () => {
      pullPayload.payload.repository.owner.type = "User";
    });
    test('should not run the scan on user account', async () => {
      await pull(context, headers);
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
          } else if (params.path === appConfig().veracodeConfigFile && params.repo === pullPayload.payload.repository.name) {
            return Promise.resolve(null);
          }
        })
      };
    })

    test('Scan execution failure scenario - veracode config file missing', async () => {
      await pull(context, headers);
    })
  });

  describe('Execute Policy scan on analysis_branch', () => {
    beforeEach(async () => {
      context.octokit.repos = {
        createDispatchEvent: jest.fn().mockImplementation(async () => { }),
        getContent: jest.fn().mockImplementation(async (params) => {
          if (params.path === appConfig().repoGroupConfigFile) {
            return Promise.resolve(null);
          } else if (params.path === appConfig().veracodeConfigFile && params.repo === appConfig().defaultOrganisationRepositoryName) {
            return Promise.resolve(veracodeConfig);
          } else if (params.path === appConfig().veracodeConfigFile && params.repo === pullPayload.payload.repository.name) {
            return Promise.resolve(null);
          }
        })
      };
    })

    test('Policy scan executed successfully', async () => {
      await pull(context, headers);
    })
  });

});