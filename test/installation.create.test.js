// Set up required Kafka environment variables before any imports
process.env.KAFKA_CLIENT_ID = 'test-client-id';
process.env.KAFKA_BROKERS = 'localhost:9092';
process.env.KAFKA_TOPIC = 'test-topic';

const { Context } = require("probot");
const createPayload = require("./fixtures/installation.created.json");
const { created } = require('../src/handlers/installation');
const { Octokit } = require("@octokit/rest");

describe("On App installed", () => {
  let initialContext = {}
  let context = Object.assign(initialContext,createPayload)
  context.octokit = new Octokit();

  describe("Something goes wrong whileing forking", () => {
    beforeEach(async () => {
      context.octokit.rest.repos = {
        createFork: jest.fn().mockImplementation(async () => {
          let err = new Error("Error");
          err.status = '4033';
          throw err;
        })
      };
    })
    test('Skipped the forking the repo', async () => {
      await created(context);
    });
  });

  describe("Repository already present in developer's account", () => {
    beforeEach(async () => {
      context.octokit.rest.repos = {
        createFork: jest.fn().mockImplementation(async () => {
          let err = new Error("Error");
          err.status = '403';
          throw err;
        })
      };
    })
    test('Skipped the forking the repo', async () => {
      await created(context);
    });
  });

  describe("Fork repo to user's account", () => {
    beforeEach(async () => {
      context.octokit.rest.repos = {
        createFork: jest.fn().mockImplementation(async () => ({ status: 202 }))
      };
    })
    test('Repo forked successfully', async () => {
      await created(context);
    });
  });

  describe('User installed the app on user account', () => {
    beforeEach(async () => {
      createPayload.payload.installation.account.type = "User";
    });
    test('Skipped the forking the repo', async () => {
      await created(context);
    })
  });
});
