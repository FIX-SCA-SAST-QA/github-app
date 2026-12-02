// Set up required environment variables before any imports
process.env.KAFKA_CLIENT_ID = 'test-client-id';
process.env.KAFKA_BROKERS = 'localhost:9092';
process.env.KAFKA_TOPIC = 'test-topic';
process.env.AWS_REGION = 'us-east-1';
process.env.AWS_S3_BUCKET_NAME = 'test-bucket';
process.env.AWS_SQS_QUEUE_NAME = 'test-queue';
process.env.MONGO_DB_URL = 'mongodb://localhost:27017';
process.env.MONGO_DB_NAME = 'test-db';

// registerHandlers.test.js
const logger = require('../src/utils/logging');
const pushModule = require('../src/handlers/push');
const pullModule = require('../src/handlers/pull');

const registerHandlers = require("../src/handlers/githubEventHandlers");
const {created, produceKafkaInstallationMessages} = require("../src/handlers/installation");
const {completedRun} = require("../src/handlers/workflow-run");
const {getIssueHandler} = require("../src/handlers/issue-handler");

jest.mock('../src/utils/logging', () => ({
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
}));

jest.mock('../src/handlers/push');
jest.mock('../src/handlers/pull');
jest.mock('../src/handlers/installation', () => ({
    created: jest.fn()
}))

jest.mock('../src/handlers/workflow-run', () => ({
    completedRun: jest.fn()
}))

jest.mock('../src/handlers/issue-handler', () => ({
    getIssueHandler: jest.fn()
}))

const createMockEventHandler = () => {
    const handlers = {};
    return {
        on: (eventName, handler) => {
            if (Array.isArray(eventName)) {
                eventName.forEach(e => handlers[e] = handler);
            } else {
                handlers[eventName] = handler;
            }
        },
        emit: async (eventName, context) => {
            if (handlers[eventName]) {
                await handlers[eventName](context);
            }
        },
        handlers
    };
};

describe('registerHandlers', () => {
    const mockHeaders = { "x-github-enterprise-host": "abc@veracode.com" };

    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('handles push event', async () => {
        const eventHandler = createMockEventHandler();
        const mockContext = {event: 'push'};

        await registerHandlers(eventHandler, mockHeaders);
        await eventHandler.emit('push', mockContext);

        expect(pushModule.push).toHaveBeenCalledWith(mockContext, mockHeaders);
    });

    test('logs error in pull handler', async () => {
        const eventHandler = createMockEventHandler();
        const mockContext = { event: 'pull_request' };
        pullModule.pull.mockImplementation(() => { throw new Error('Test error'); });

        await registerHandlers(eventHandler, mockHeaders);
        await eventHandler.emit('pull_request', mockContext);

        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('Error in pull_request handler'));
    });

    test('handles workflow_run.completed', async () => {
        const eventHandler = createMockEventHandler();
        const mockContext = { event: 'workflow_run.completed' };

        await registerHandlers(eventHandler, mockHeaders);
        await eventHandler.emit('workflow_run.completed', mockContext);

        expect(completedRun).toHaveBeenCalledWith(mockContext, mockHeaders);
    });

    test('handles issues.opened event', async () => {
        const eventHandler = createMockEventHandler();
        const mockContext = { event: 'issues.opened' };

        await registerHandlers(eventHandler, mockHeaders);
        await eventHandler.emit('issues.opened', mockContext);

        expect(getIssueHandler).toHaveBeenCalledWith(mockContext, mockHeaders);
    });

})