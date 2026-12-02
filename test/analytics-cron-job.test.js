// analytics-cron-job.test.js

const mockExit = jest.spyOn(process, "exit").mockImplementation(() => {});

describe("Analytics Cron Job Main Logic", () => {
    let mockRepository;
    let originalProcessExitCode;
    let originalAwsRegion;
    let originalAwsBucketName;

    const mockLogger = {
        info: jest.fn(),
        error: jest.fn(),
        warn: jest.fn(),
        debug: jest.fn(),
    };

    const mockConnectDatabase = jest.fn();
    const mockDisconnectDatabase = jest.fn();

    const mockAppDataSource = {
        getRepository: jest.fn(),
    };

    const mockConvertToCSV = jest.fn();
    const mockUploadToS3 = jest.fn();
    const mockStreamScansToCSV = jest.fn();

    const mockFs = {
        existsSync: jest.fn(),
        mkdirSync: jest.fn(),
        writeFileSync: jest.fn(),
        unlinkSync: jest.fn(),
    };

    const mockPath = {
        join: jest.fn((...args) => args.join("/")),
    };

    const setupModuleMocks = () => {
        jest.doMock("../src/utils/logging", () => mockLogger);

        jest.doMock("../src/db", () => ({
            connectDatabase: mockConnectDatabase,
            disconnectDatabase: mockDisconnectDatabase,
            AppDataSource: mockAppDataSource,
        }));

        jest.doMock("../src/entities/scans.entity", () => ({}));

        jest.doMock("../src/constant", () => ({
            monthNames: [
                "Jan", "Feb", "Mar", "Apr", "May", "Jun",
                "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
            ],
        }));

        jest.doMock("../src/utils/analytics-utils", () => ({
            convertToCSV: mockConvertToCSV,
            uploadToS3: mockUploadToS3,
            streamScansToCSV: mockStreamScansToCSV,
        }));

        jest.doMock("fs", () => mockFs);
        jest.doMock("path", () => mockPath);
        jest.doMock("dotenv", () => ({
            config: jest.fn(),
        }));
    };

    const waitForProcessExit = async () => {
        const timeoutMs = 1000;
        const startedAt = Date.now();

        while (Date.now() - startedAt < timeoutMs) {
            if (mockExit.mock.calls.length > 0) {
                return;
            }

            await new Promise((resolve) => setTimeout(resolve, 10));
        }

        throw new Error("Timed out waiting for analytics cron job to complete");
    };

    const runCronJob = async () => {
        setupModuleMocks();

        jest.isolateModules(() => {
            require("../src/analytics-cron-job");
        });

        await waitForProcessExit();
    };

    beforeEach(() => {
        jest.resetModules();
        jest.clearAllMocks();

        originalProcessExitCode = process.exitCode;
        originalAwsRegion = process.env.AWS_REGION;
        originalAwsBucketName = process.env.AWS_S3_ANALYTICS_BUCKET_NAME;

        process.exitCode = undefined;
        process.env.AWS_REGION = "us-east-1";
        process.env.AWS_S3_ANALYTICS_BUCKET_NAME = "test-bucket";

        mockRepository = {
            createQueryBuilder: jest.fn().mockReturnThis(),
            select: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            groupBy: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            addOrderBy: jest.fn().mockReturnThis(),
            getCount: jest.fn(),
            getRawMany: jest.fn(),
        };

        mockAppDataSource.getRepository.mockReturnValue(mockRepository);

        mockConnectDatabase.mockResolvedValue();
        mockDisconnectDatabase.mockResolvedValue();

        mockConvertToCSV.mockReturnValue("mock,summary,csv\n1,2,3");
        mockStreamScansToCSV.mockResolvedValue("mock,detailed,csv\n1,2,3");
        mockUploadToS3.mockResolvedValue({ ETag: "mock-etag" });

        mockFs.existsSync.mockReturnValue(true);
        mockFs.mkdirSync.mockReturnValue(undefined);
        mockFs.writeFileSync.mockReturnValue(undefined);
        mockFs.unlinkSync.mockReturnValue(undefined);
    });

    afterEach(() => {
        process.exitCode = originalProcessExitCode;
        process.env.AWS_REGION = originalAwsRegion;
        process.env.AWS_S3_ANALYTICS_BUCKET_NAME = originalAwsBucketName;
    });

    afterAll(() => {
        mockExit.mockRestore();
        jest.resetModules();
    });

    describe("Successful execution with data", () => {
        it("should execute complete analytics job successfully", async () => {
            mockRepository.getCount.mockResolvedValue(2);
            mockRepository.getRawMany.mockResolvedValue([
                {
                    organization_name: "org1",
                    repository_name: "repo1",
                    scan_type: "SAST",
                    scan_count: 5,
                },
            ]);

            mockFs.existsSync.mockReturnValue(false);

            await runCronJob();

            expect(mockLogger.info).toHaveBeenCalledWith("========================================");
            expect(mockLogger.info).toHaveBeenCalledWith(
                "Analytics Cron Job Starting",
                expect.any(Object)
            );

            expect(mockConnectDatabase).toHaveBeenCalledTimes(1);
            expect(mockLogger.info).toHaveBeenCalledWith("Initiating database connection...");

            expect(mockAppDataSource.getRepository).toHaveBeenCalledTimes(1);

            expect(mockRepository.createQueryBuilder).toHaveBeenCalledTimes(2);
            expect(mockRepository.getCount).toHaveBeenCalledTimes(1);
            expect(mockRepository.getRawMany).toHaveBeenCalledTimes(1);

            expect(mockStreamScansToCSV).toHaveBeenCalledTimes(1);
            expect(mockStreamScansToCSV).toHaveBeenCalledWith(
                mockRepository,
                expect.any(Date),
                expect.any(Date)
            );

            expect(mockConvertToCSV).toHaveBeenCalledTimes(1);
            expect(mockConvertToCSV).toHaveBeenCalledWith([
                {
                    organization_name: "org1",
                    repository_name: "repo1",
                    scan_type: "SAST",
                    scan_count: 5,
                },
            ]);

            expect(mockFs.existsSync).toHaveBeenCalledTimes(1);
            expect(mockFs.mkdirSync).toHaveBeenCalledWith(expect.any(String), {
                recursive: true,
            });

            expect(mockFs.writeFileSync).toHaveBeenCalledTimes(2);
            expect(mockUploadToS3).toHaveBeenCalledTimes(2);
            expect(mockFs.unlinkSync).toHaveBeenCalledTimes(2);

            expect(mockLogger.info).toHaveBeenCalledWith(
                "Analytics export completed successfully with S3 upload",
                expect.any(Object)
            );

            expect(mockLogger.info).toHaveBeenCalledWith(
                "Analytics Cron Job completed successfully",
                expect.any(Object)
            );

            expect(mockDisconnectDatabase).toHaveBeenCalledTimes(1);
            expect(mockExit).toHaveBeenCalledWith(0);
        });
    });

    describe("No data scenario", () => {
        it("should handle empty scan records gracefully", async () => {
            mockRepository.getCount.mockResolvedValue(0);
            mockRepository.getRawMany.mockResolvedValue([]);

            await runCronJob();

            expect(mockRepository.getCount).toHaveBeenCalledTimes(1);
            expect(mockRepository.getRawMany).toHaveBeenCalledTimes(1);

            expect(mockLogger.warn).toHaveBeenCalledWith("No scan records found in database");

            expect(mockStreamScansToCSV).not.toHaveBeenCalled();
            expect(mockConvertToCSV).not.toHaveBeenCalled();
            expect(mockFs.writeFileSync).not.toHaveBeenCalled();
            expect(mockUploadToS3).not.toHaveBeenCalled();
            expect(mockFs.unlinkSync).not.toHaveBeenCalled();

            expect(mockLogger.info).toHaveBeenCalledWith(
                "Analytics Cron Job completed successfully",
                expect.any(Object)
            );

            expect(mockDisconnectDatabase).toHaveBeenCalledTimes(1);
            expect(mockExit).toHaveBeenCalledWith(0);
        });
    });

    describe("Database connection failure", () => {
        it("should handle database connection failure", async () => {
            mockConnectDatabase.mockRejectedValue(new Error("Connection failed"));

            await runCronJob();

            expect(mockLogger.error).toHaveBeenCalledWith(
                "Analytics Cron Job failed",
                expect.objectContaining({
                    error: "Connection failed",
                    dbConnected: false,
                })
            );

            expect(process.exitCode).toBe(1);
            expect(mockDisconnectDatabase).not.toHaveBeenCalled();
            expect(mockExit).toHaveBeenCalledWith(1);
        });
    });

    describe("S3 upload failure", () => {
        it("should handle S3 upload failure gracefully", async () => {
            mockRepository.getCount.mockResolvedValue(1);
            mockRepository.getRawMany.mockResolvedValue([
                {
                    organization_name: "org1",
                    repository_name: "repo1",
                    scan_type: "SAST",
                    scan_count: 1,
                },
            ]);

            mockUploadToS3.mockRejectedValue(new Error("S3 Upload Failed"));

            await runCronJob();

            expect(mockStreamScansToCSV).toHaveBeenCalledTimes(1);
            expect(mockConvertToCSV).toHaveBeenCalledTimes(1);
            expect(mockFs.writeFileSync).toHaveBeenCalledTimes(2);

            // First upload fails, so second upload will not execute
            expect(mockUploadToS3).toHaveBeenCalledTimes(1);

            expect(mockLogger.error).toHaveBeenCalledWith(
                "S3 upload failed, but continuing with local analytics processing",
                expect.objectContaining({
                    error: "S3 Upload Failed",
                    bucket: "test-bucket",
                    region: "us-east-1",
                })
            );

            expect(mockFs.unlinkSync).toHaveBeenCalledTimes(2);

            expect(mockLogger.info).toHaveBeenCalledWith(
                "Analytics export completed successfully (local files only - S3 upload failed)",
                expect.any(Object)
            );

            expect(mockLogger.info).toHaveBeenCalledWith(
                "Analytics Cron Job completed successfully",
                expect.any(Object)
            );

            expect(mockDisconnectDatabase).toHaveBeenCalledTimes(1);
            expect(mockExit).toHaveBeenCalledWith(0);
        });
    });

    describe("S3 region mismatch error", () => {
        it("should provide specific guidance for region mismatch", async () => {
            mockRepository.getCount.mockResolvedValue(1);
            mockRepository.getRawMany.mockResolvedValue([
                {
                    organization_name: "org1",
                    repository_name: "repo1",
                    scan_type: "SAST",
                    scan_count: 1,
                },
            ]);

            const regionError = new Error("The bucket is in a different region");
            regionError.name = "PermanentRedirect";

            mockUploadToS3.mockRejectedValue(regionError);

            await runCronJob();

            expect(mockLogger.warn).toHaveBeenCalledWith(
                "S3 bucket appears to be in a different region. Check AWS_REGION environment variable.",
                expect.objectContaining({
                    currentRegion: "us-east-1",
                    suggestion: "Set AWS_REGION to the correct bucket region",
                })
            );

            expect(mockLogger.info).toHaveBeenCalledWith(
                "Analytics Cron Job completed successfully",
                expect.any(Object)
            );

            expect(mockExit).toHaveBeenCalledWith(0);
        });
    });

    describe("File cleanup failure", () => {
        it("should handle file cleanup errors gracefully", async () => {
            mockRepository.getCount.mockResolvedValue(1);
            mockRepository.getRawMany.mockResolvedValue([
                {
                    organization_name: "org1",
                    repository_name: "repo1",
                    scan_type: "SAST",
                    scan_count: 1,
                },
            ]);

            mockFs.unlinkSync.mockImplementation(() => {
                throw new Error("File deletion failed");
            });

            await runCronJob();

            expect(mockFs.unlinkSync).toHaveBeenCalledTimes(2);

            expect(mockLogger.warn).toHaveBeenCalledWith(
                "Failed to clean up temporary file",
                expect.objectContaining({
                    error: "File deletion failed",
                })
            );

            expect(mockLogger.info).toHaveBeenCalledWith(
                "Analytics Cron Job completed successfully",
                expect.any(Object)
            );

            expect(mockDisconnectDatabase).toHaveBeenCalledTimes(1);
            expect(mockExit).toHaveBeenCalledWith(0);
        });
    });

    describe("Database disconnection failure", () => {
        it("should handle database disconnection failure", async () => {
            mockDisconnectDatabase.mockRejectedValue(new Error("Disconnect failed"));

            mockRepository.getCount.mockResolvedValue(0);
            mockRepository.getRawMany.mockResolvedValue([]);

            await runCronJob();

            expect(mockDisconnectDatabase).toHaveBeenCalledTimes(1);

            expect(mockLogger.error).toHaveBeenCalledWith(
                "Failed to close database connection",
                expect.objectContaining({
                    error: "Disconnect failed",
                })
            );

            expect(mockLogger.info).toHaveBeenCalledWith(
                "Analytics Cron Job process ending",
                expect.any(Object)
            );

            expect(mockExit).toHaveBeenCalledWith(0);
        });
    });
});