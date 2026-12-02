// Set up environment variables before any imports
process.env.AWS_REGION = 'us-east-1';
process.env.AWS_S3_BUCKET_NAME = 'test-bucket';
process.env.AWS_SQS_QUEUE_NAME = 'test-queue';
process.env.MONGO_DB_URL = 'mongodb://localhost:27017';
process.env.MONGO_DB_NAME = 'test-db';

const workflowJobCompletedPayload = require("./fixtures/workflow-job-completed.json");
const { completedJob } = require('../src/handlers/workflow-job');
const {Octokit} = require("@octokit/rest");
const pullPayload = require("./fixtures/pull.json");
const appConfig = require("../src/app-config");
const veracodeConfig = require("./fixtures/veracodeConfig.json");
const repoList = require("./fixtures/repoList.json");
const { S3Client, PutObjectCommand, __mocks__} = require('@aws-sdk/client-s3');
const { MongoClient } = require('mongodb');

// Mock AWS config
jest.mock('../src/utils/awsConfig', () => ({
    s3Client: {
        send: jest.fn()
    },
    sqsClient: {
        send: jest.fn()
    },
    bucketName: 'test-bucket',
    queueName: 'test-queue',
    region: 'us-east-1'
}));

jest.mock('@aws-sdk/client-s3', () => {
    const mockSend = jest.fn();
    return {
        S3Client: jest.fn(() => ({
            send: mockSend,
        })),
        PutObjectCommand: jest.fn(),
        __mocks__: { mockSend },
    };
});

jest.mock('mongodb', () => {
    const originalModule = jest.requireActual('mongodb');
    return {
        ...originalModule,
        MongoClient: {
            connect: jest.fn(),
        },
    };
});

describe('Workflow job handler test cases', () => {
    beforeAll(() => {
        const { __mocks__ } = require('@aws-sdk/client-s3');
        mockSend = __mocks__.mockSend;

        MongoClient.connect.mockResolvedValue({
            db: () => ({
                collection: () => ({
                    findOne: jest.fn().mockResolvedValue({ scmAppInstallId: '58769161', veracodeOrgUUId: 'a925d3e4-a701'}),
                }),
            }),
        });
    });

    let context;
    const headers = { "x-github-enterprise-host": "abc@veracode.com" };
    beforeEach(async () => {
        let token = 'secret42';
        context = Object.assign({},workflowJobCompletedPayload);
        context.octokit = new Octokit();
        context.octokit.apps = {
            createInstallationAccessToken: jest.fn().mockImplementation(async () => ({ data: { token } })),
        };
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
            }),
        };
        context.octokit.rest.actions = {
            downloadJobLogsForWorkflowRun: jest.fn().mockImplementation(async () => ({
                status: 200,
                data: JSON.stringify({
                    "status": 200,
                    "url": "https://pipelinesghubeus13.actions.githubusercontent.com/7wmC9CmpdVaSFLQcUDlc1XCTLAcZ5QbKnFvQVe050HOszjJfwD/_apis/pipelines/1/runs/5/signedartifactscontent?artifactName=policy-flaws&urlExpires=2023-10-03T04%3A53%3A40.1204424Z&urlSigningMethod=HMACV2&urlSignature=KJRV2OnYoCxyUz7wXRv%2BK%2FxENiDVb3eKQZUX1V%2F6adM%3D",
                    "headers": {
                        "accept-ranges": "bytes",
                        "access-control-allow-origin": "*",
                        "access-control-expose-headers": "x-ms-request-id,Server,x-ms-version,Content-Type,Last-Modified,ETag,x-ms-creation-time,Content-MD5,x-ms-lease-status,x-ms-lease-state,x-ms-blob-type,x-ms-server-encrypted,Accept-Ranges,Content-Length,Date,Transfer-Encoding",
                        "content-length": "26490",

                    },
                    "data": "test data"
                })
            }))
        };
    })
    test('should run workflow job', async () => {
        await completedJob(context, headers);
    })
});