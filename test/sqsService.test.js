// Set up AWS environment variables before any imports
process.env.AWS_REGION = 'us-east-1';
process.env.AWS_S3_BUCKET_NAME = 'test-bucket';
process.env.AWS_SQS_QUEUE_NAME = 'test-queue';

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

// Mock SQS SDK
jest.mock('@aws-sdk/client-sqs', () => ({
    SQSClient: jest.fn(),
    SendMessageCommand: jest.fn(),
    GetQueueUrlCommand: jest.fn(),
}));

const { SQSClient, SendMessageCommand,GetQueueUrlCommand } = require('@aws-sdk/client-sqs');
const {sendMessageToSqs} = require("../src/services/sqsService");
const { sqsClient } = require('../src/utils/awsConfig');

describe('sendMessageToSqs', () => {
    const queueName = 'test-queue';
    const queueUrl = 'https://sqs.us-east-1.amazonaws.com/123456789012/test-queue';
    const messageBody = 'Test message';
    const mockResponse = { MessageId: '12345',QueueUrl: queueUrl };

    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('should send a message to SQS and return the response', async () => {
        // Mock both GetQueueUrlCommand and SendMessageCommand responses
        sqsClient.send
            .mockResolvedValueOnce({ QueueUrl: queueUrl }) // First call for GetQueueUrlCommand
            .mockResolvedValueOnce(mockResponse); // Second call for SendMessageCommand

        await sendMessageToSqs(queueName, messageBody);

        expect(SendMessageCommand).toHaveBeenCalledWith({
            QueueUrl: queueUrl,
            MessageBody: messageBody,
        });
        expect(GetQueueUrlCommand).toHaveBeenCalledWith({
            QueueName: queueName
        });
        expect(SendMessageCommand).toHaveBeenCalledTimes(1);
        expect(GetQueueUrlCommand).toHaveBeenCalledTimes(1);
        expect(sqsClient.send).toHaveBeenCalledTimes(2); // One for queue URL, one for sending message
    });

});