const mockExit = jest.spyOn(process, "exit").mockImplementation(() => {});

describe("Fix Request Cleanup Cron Job", () => {
    let originalProcessExitCode;

    const mockLogger = {
        info: jest.fn(),
        error: jest.fn(),
        warn: jest.fn(),
        debug: jest.fn(),
    };

    const mockConnectDatabase = jest.fn();
    const mockDisconnectDatabase = jest.fn();
    const mockDeleteExpiredFixRequests = jest.fn();

    const waitForProcessExit = async () => {
        const timeoutMs = 1000;
        const startedAt = Date.now();

        while (Date.now() - startedAt < timeoutMs) {
            if (mockExit.mock.calls.length > 0) {
                return;
            }

            await new Promise((resolve) => setTimeout(resolve, 10));
        }

        throw new Error("Timed out waiting for fix request cleanup cron job to complete");
    };

    const runCronJob = async () => {
        jest.doMock("../src/utils/logging", () => mockLogger);
        jest.doMock("../src/db", () => ({
            connectDatabase: mockConnectDatabase,
            disconnectDatabase: mockDisconnectDatabase,
        }));
        jest.doMock("../src/services/fixRequestRepository", () => ({
            deleteExpiredFixRequests: mockDeleteExpiredFixRequests,
        }));
        jest.doMock("dotenv", () => ({ config: jest.fn() }));

        jest.isolateModules(() => {
            require("../src/fix-request-cleanup-cron-job");
        });

        await waitForProcessExit();
    };

    beforeEach(() => {
        jest.resetModules();
        jest.clearAllMocks();

        originalProcessExitCode = process.exitCode;
        process.exitCode = undefined;

        mockConnectDatabase.mockResolvedValue();
        mockDisconnectDatabase.mockResolvedValue();
        mockDeleteExpiredFixRequests.mockResolvedValue(3);
    });

    afterEach(() => {
        process.exitCode = originalProcessExitCode;
    });

    afterAll(() => {
        mockExit.mockRestore();
        jest.resetModules();
    });

    it("sweeps expired records and exits 0", async () => {
        await runCronJob();

        expect(mockConnectDatabase).toHaveBeenCalledTimes(1);
        expect(mockDeleteExpiredFixRequests).toHaveBeenCalledTimes(1);
        expect(mockLogger.info).toHaveBeenCalledWith(
            "[FIX_REQUEST_CLEANUP_JOB] Completed: 3 expired records deleted"
        );
        expect(mockDisconnectDatabase).toHaveBeenCalledTimes(1);
        expect(mockExit).toHaveBeenCalledWith(0);
    });

    it("exits 1 when the database connection fails, without sweeping", async () => {
        mockConnectDatabase.mockRejectedValue(new Error("Connection failed"));

        await runCronJob();

        expect(mockDeleteExpiredFixRequests).not.toHaveBeenCalled();
        expect(mockDisconnectDatabase).not.toHaveBeenCalled();
        expect(mockExit).toHaveBeenCalledWith(1);
    });

    it("exits 1 when the sweep fails, after disconnecting", async () => {
        mockDeleteExpiredFixRequests.mockRejectedValue(new Error("Delete failed"));

        await runCronJob();

        expect(mockLogger.error).toHaveBeenCalledWith(
            expect.stringContaining("[FIX_REQUEST_CLEANUP_JOB] Failed: Delete failed")
        );
        expect(mockDisconnectDatabase).toHaveBeenCalledTimes(1);
        expect(mockExit).toHaveBeenCalledWith(1);
    });

    it("still exits 0 when closing the connection fails", async () => {
        mockDisconnectDatabase.mockRejectedValue(new Error("Disconnect failed"));

        await runCronJob();

        expect(mockLogger.error).toHaveBeenCalledWith(
            "[FIX_REQUEST_CLEANUP_JOB] Failed to close database connection: Disconnect failed"
        );
        expect(mockExit).toHaveBeenCalledWith(0);
    });
});
