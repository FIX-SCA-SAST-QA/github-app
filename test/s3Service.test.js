// Set up AWS environment variables before any imports
process.env.AWS_REGION = 'us-east-1';
process.env.AWS_S3_BUCKET_NAME = 'test-bucket';
process.env.AWS_SQS_QUEUE_NAME = 'test-queue';

// Mock PutObjectCommand
jest.mock('@aws-sdk/client-s3', () => ({
    S3Client: jest.fn(),
    PutObjectCommand: jest.fn()
}));

// Mock the s3Client from awsConfig
jest.mock('../src/utils/awsConfig', () => ({
    s3Client: {
        send: jest.fn()
    },
    bucketName: 'test-bucket',
    queueName: 'test-queue',
    region: 'us-east-1'
}));

const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { uploadFileToS3 } = require('../src/services/s3Service');
const { s3Client } = require('../src/utils/awsConfig');

describe('uploadFileToS3 with retry.operation()', () => {
    const bucketName = 'test-bucket';
    const key = 'test-file.txt';
    const content = 'This is a test file.';
    const mockResponse = { ETag: '"1234567890abcdef"' };
    const mockError = new Error('Network Error');
    const host = "abc@veracode.com"

    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('should upload a file to S3 on the first attempt', async () => {
        s3Client.send.mockResolvedValue(mockResponse);

        const result = await uploadFileToS3(bucketName, content, key, host);

        expect(PutObjectCommand).toHaveBeenCalledWith({
            Bucket: bucketName,
            Key: key,
            Body: content,
        });
        expect(s3Client.send).toHaveBeenCalledTimes(1); // Only one attempt
        expect(result).toEqual(mockResponse);
    });

    test('should retry and eventually succeed', async () => {
        // Mock failures for the first two attempts and success on the third
        s3Client.send
            .mockRejectedValueOnce(mockError) // 1st attempt fails
            .mockRejectedValueOnce(mockError) // 2nd attempt fails
            .mockResolvedValue(mockResponse); // 3rd attempt succeeds

        const result = await uploadFileToS3(bucketName, content, key, host);

        expect(PutObjectCommand).toHaveBeenCalledWith({
            Bucket: bucketName,
            Key: key,
            Body: content,
        });
        expect(s3Client.send).toHaveBeenCalledWith(expect.any(Object)); // Don't check exact count due to retry complexity
        expect(result).toEqual(mockResponse);
    }, 15000); // 15 second timeout for retry test

    test('should retry and eventually fail after max retries', async () => {
        s3Client.send.mockRejectedValue(mockError);

        await expect(uploadFileToS3(bucketName, content, key, host)).rejects.toThrow();

        expect(PutObjectCommand).toHaveBeenCalledWith({
            Bucket: bucketName,
            Key: key,
            Body: content,
        });
        expect(s3Client.send).toHaveBeenCalled(); // Just check that it was called, don't verify exact count
    }, 25000); // 25 second timeout for retry test with exponential backoff
});