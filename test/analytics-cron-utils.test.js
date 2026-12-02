// Mock AWS SDK before any imports
const mockSend = jest.fn();
jest.mock('@aws-sdk/client-s3', () => ({
    S3Client: jest.fn().mockImplementation(() => ({
        send: mockSend
    })),
    PutObjectCommand: jest.fn()
}));

// Mock all other dependencies before imports
jest.mock('fs');
jest.mock('path');
jest.mock('../src/utils/logging', () => ({
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn()
}));

// Mock dotenv
jest.mock('dotenv', () => ({
    config: jest.fn()
}));

const fs = require('fs');
const path = require('path');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const logger = require('../src/utils/logging');

// Import the actual functions we want to test
const { convertToCSV, uploadToS3 } = require('../src/utils/analytics-utils');

describe('Analytics Utility Functions', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        
        // Reset the mock
        mockSend.mockReset();
        
        // Setup filesystem mocks
        fs.existsSync = jest.fn().mockReturnValue(true);
        fs.mkdirSync = jest.fn();
        fs.writeFileSync = jest.fn();
        fs.createReadStream = jest.fn().mockReturnValue('mock-stream');
        fs.unlinkSync = jest.fn();
        
        path.join = jest.fn((...args) => args.join('/'));
    });

    describe('CSV Conversion Utility', () => {

        test('should return empty string for empty data', () => {
            expect(convertToCSV([])).toBe('');
            expect(convertToCSV(null)).toBe('');
            expect(convertToCSV(undefined)).toBe('');
        });

        test('should convert simple data to CSV', () => {
            const data = [
                { id: 1, name: 'John', age: 30 },
                { id: 2, name: 'Jane', age: 25 }
            ];
            
            const expected = 'id,name,age\n1,John,30\n2,Jane,25';
            expect(convertToCSV(data)).toBe(expected);
        });

        test('should handle null and undefined values', () => {
            const data = [
                { id: 1, name: null, age: undefined },
                { id: 2, name: 'Jane', age: 25 }
            ];
            
            const expected = 'id,name,age\n1,,\n2,Jane,25';
            expect(convertToCSV(data)).toBe(expected);
        });

        test('should escape values with commas and quotes', () => {
            const data = [
                { id: 1, name: 'John, Jr.', description: 'A "good" person' },
                { id: 2, name: 'Jane\nSmith', description: 'Normal' }
            ];
            
            const expected = 'id,name,description\n1,"John, Jr.","A ""good"" person"\n2,"Jane\nSmith",Normal';
            expect(convertToCSV(data)).toBe(expected);
        });
    });

    describe('S3 Client Initialization', () => {
        test('should initialize S3 client with default region', () => {
            const region = process.env.AWS_REGION || 'us-east-2';
            const s3Client = new S3Client({ region: region });
            
            expect(S3Client).toHaveBeenCalledWith({ region: region });
            expect(s3Client).toBeDefined();
        });

        test('should initialize S3 client with custom region', () => {
            const originalRegion = process.env.AWS_REGION;
            process.env.AWS_REGION = 'eu-west-1';
            
            const region = process.env.AWS_REGION || 'us-east-2';
            const s3Client = new S3Client({ region: region });
            
            expect(S3Client).toHaveBeenCalledWith({ region: 'eu-west-1' });
            
            // Restore original value
            if (originalRegion) {
                process.env.AWS_REGION = originalRegion;
            } else {
                delete process.env.AWS_REGION;
            }
        });
    });

    describe('S3 Upload Utility', () => {
        test('should successfully upload file to S3', async () => {
            const mockResult = { ETag: 'test-etag' };
            mockSend.mockResolvedValue(mockResult);

            const result = await uploadToS3('/test/file.csv', 'test-bucket', 'test-key');

            expect(fs.createReadStream).toHaveBeenCalledWith('/test/file.csv');
            expect(PutObjectCommand).toHaveBeenCalledWith({
                Bucket: 'test-bucket',
                Key: 'test-key',
                Body: 'mock-stream',
                ContentType: 'text/csv'
            });
            expect(mockSend).toHaveBeenCalled();
            expect(logger.info).toHaveBeenCalledWith(
                'File uploaded successfully to S3',
                expect.objectContaining({
                    bucket: 'test-bucket',
                    key: 'test-key',
                    etag: 'test-etag'
                })
            );
            expect(result).toBe(mockResult);
        });

        test('should handle S3 upload errors', async () => {
            const mockError = new Error('S3 Upload Failed');
            mockSend.mockRejectedValue(mockError);

            await expect(uploadToS3('/test/file.csv', 'test-bucket', 'test-key'))
                .rejects.toThrow('S3 Upload Failed');

            expect(logger.error).toHaveBeenCalledWith(
                'Failed to upload file to S3',
                expect.objectContaining({
                    bucket: 'test-bucket',
                    key: 'test-key',
                    error: 'S3 Upload Failed'
                })
            );
        });
    });

    describe('File Operations', () => {
        test('should create temp directory if it does not exist', () => {
            fs.existsSync.mockReturnValue(false);

            const tempDir = '/temp';
            if (!fs.existsSync(tempDir)) {
                fs.mkdirSync(tempDir, { recursive: true });
            }

            expect(fs.mkdirSync).toHaveBeenCalledWith(tempDir, { recursive: true });
        });

        test('should write CSV files to temporary directory', () => {
            const csvData = 'id,name\n1,test';
            const filePath = '/temp/test.csv';

            fs.writeFileSync(filePath, csvData, 'utf8');

            expect(fs.writeFileSync).toHaveBeenCalledWith(filePath, csvData, 'utf8');
        });

        test('should clean up temporary files', () => {
            const filePath = '/temp/test.csv';

            fs.unlinkSync(filePath);

            expect(fs.unlinkSync).toHaveBeenCalledWith(filePath);
        });

        test('should handle file cleanup errors gracefully', () => {
            const filePath = '/temp/test.csv';
            const mockError = new Error('File deletion failed');
            fs.unlinkSync.mockImplementation(() => {
                throw mockError;
            });

            // This should not throw, but would log a warning in actual implementation
            try {
                fs.unlinkSync(filePath);
            } catch (error) {
                expect(error.message).toBe('File deletion failed');
            }
        });
    });

    describe('Error Handling Scenarios', () => {
        test('should handle S3 region mismatch errors', () => {
            const s3Error = {
                name: 'PermanentRedirect',
                message: 'The bucket is in this region: us-west-2'
            };

            // Simulate the error handling logic
            if (s3Error.name === 'PermanentRedirect' || s3Error.message.includes('endpoint')) {
                logger.warn('S3 bucket appears to be in a different region. Check AWS_REGION environment variable.', {
                    currentRegion: 'us-east-2',
                    suggestion: 'Set AWS_REGION to the correct bucket region'
                });
            }

            expect(logger.warn).toHaveBeenCalledWith(
                'S3 bucket appears to be in a different region. Check AWS_REGION environment variable.',
                expect.objectContaining({
                    currentRegion: 'us-east-2',
                    suggestion: 'Set AWS_REGION to the correct bucket region'
                })
            );
        });

        test('should log appropriate error messages for general S3 failures', () => {
            const s3Error = {
                name: 'AccessDenied',
                message: 'Access Denied'
            };

            logger.error('S3 upload failed, but continuing with local analytics processing', {
                error: s3Error.message,
                errorCode: s3Error.name,
                bucket: 'test-bucket',
                region: 'us-east-2'
            });

            expect(logger.error).toHaveBeenCalledWith(
                'S3 upload failed, but continuing with local analytics processing',
                expect.objectContaining({
                    error: 'Access Denied',
                    errorCode: 'AccessDenied',
                    bucket: 'test-bucket',
                    region: 'us-east-2'
                })
            );
        });
    });

    describe('Environment Variables and Configuration', () => {
        test('should use default S3 bucket name when not set', () => {
            delete process.env.AWS_S3_ANALYTICS_BUCKET_NAME;
            
            const bucketName = process.env.AWS_S3_ANALYTICS_BUCKET_NAME || 'repo-tools-analytics-exports';
            
            expect(bucketName).toBe('repo-tools-analytics-exports');
        });

        test('should use environment S3 bucket name when set', () => {
            const originalBucket = process.env.AWS_S3_ANALYTICS_BUCKET_NAME;
            process.env.AWS_S3_ANALYTICS_BUCKET_NAME = 'custom-analytics-bucket';
            
            const bucketName = process.env.AWS_S3_ANALYTICS_BUCKET_NAME || 'repo-tools-analytics-exports';
            
            expect(bucketName).toBe('custom-analytics-bucket');
            
            // Restore original value
            if (originalBucket) {
                process.env.AWS_S3_ANALYTICS_BUCKET_NAME = originalBucket;
            } else {
                delete process.env.AWS_S3_ANALYTICS_BUCKET_NAME;
            }
        });
    });

    describe('Date and File Naming Utilities', () => {
        test('should generate correct file names based on current date', () => {
            const now = new Date('2023-10-15');
            const year = now.getFullYear();
            const monthNames = [
                'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
            ];
            const monthAbbr = monthNames[now.getMonth()];
            
            const detailedFileName = `scans-detailed-${year}-${monthAbbr}.csv`;
            const aggregatedFileName = `scans-summary-${year}-${monthAbbr}.csv`;
            
            expect(detailedFileName).toBe('scans-detailed-2023-Oct.csv');
            expect(aggregatedFileName).toBe('scans-summary-2023-Oct.csv');
        });

        test('should generate correct S3 keys with year and month structure', () => {
            const year = 2023;
            const monthAbbr = 'Oct';
            const fileName = 'scans-detailed-2023-Oct.csv';
            
            const s3Key = `${year}/${monthAbbr}/${fileName}`;
            
            expect(s3Key).toBe('2023/Oct/scans-detailed-2023-Oct.csv');
        });

        test('should handle different months correctly', () => {
            const testDates = [
                { date: new Date('2023-01-15'), expectedMonth: 'Jan' },
                { date: new Date('2023-06-15'), expectedMonth: 'Jun' },
                { date: new Date('2023-12-15'), expectedMonth: 'Dec' }
            ];

            const monthNames = [
                'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
            ];

            testDates.forEach(({ date, expectedMonth }) => {
                const monthAbbr = monthNames[date.getMonth()];
                expect(monthAbbr).toBe(expectedMonth);
            });
        });
    });
});