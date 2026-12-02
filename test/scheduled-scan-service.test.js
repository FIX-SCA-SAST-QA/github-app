const { updateScanStatusToScheduledService, syncInstallationManager } = require('../src/services/scheduled-scan-service');
const appConfig = require('../src/app-config');
const logger = require('../src/utils/logging');
const RestUtil = require('../src/utils/restUtil');
const { HttpStatusCode } = require('axios');

jest.mock('../src/app-config', () => jest.fn(() => ({
    commonBackendURL: 'https://api.example.com',
    updateScanStatusUri: '/api/scan/complete',
    installationManagerUri: '/api/installation/sync'
})));

jest.mock('../src/utils/logging', () => ({
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn()
}));

jest.mock('../src/utils/restUtil', () => ({
    post: jest.fn()
}));

describe('updateScanStatusToScheduledService', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('should log successful API call when response status is 200 and data.status is 200', async () => {
        const mockResponse = {
            status: HttpStatusCode.Ok,
            data: {
                status: HttpStatusCode.Ok
            }
        };

        RestUtil.post.mockResolvedValue(mockResponse);

        await updateScanStatusToScheduledService(
            'org-123',
            'inst-456',
            'success',
            'repo-789',
            'repo-name'
        );

        expect(RestUtil.post).toHaveBeenCalledWith(
            'https://api.example.com/api/scan/complete',
            {
                orgId: 'org-123',
                installationId: 'inst-456',
                buildStatus: 'success',
                repositoryId: 'repo-789',
                repositoryName: 'repo-name'
            }
        );

        expect(logger.info).toHaveBeenCalledWith(
            expect.stringContaining('Complete-scan API call successful')
        );
        expect(logger.error).not.toHaveBeenCalled();
    });

    it('should log error when response status is not 200', async () => {
        const mockResponse = {
            status: HttpStatusCode.BadRequest,
            data: {
                message: 'Invalid request'
            }
        };

        RestUtil.post.mockResolvedValue(mockResponse);

        await updateScanStatusToScheduledService(
            'org-123',
            'inst-456',
            'failure',
            'repo-789',
            'repo-name'
        );

        expect(logger.error).toHaveBeenCalledWith(
            expect.stringContaining('Complete-scan API call failed')
        );
    });

    it('should log error when data.status is not 200', async () => {
        const mockResponse = {
            status: HttpStatusCode.Ok,
            data: {
                status: HttpStatusCode.InternalServerError,
                message: 'Server error'
            }
        };

        RestUtil.post.mockResolvedValue(mockResponse);

        await updateScanStatusToScheduledService(
            'org-123',
            'inst-456',
            'failure',
            'repo-789',
            'repo-name'
        );

        expect(logger.error).toHaveBeenCalledWith(
            expect.stringContaining('Complete-scan API call failed')
        );
    });

    it('should handle API call exception gracefully', async () => {
        const error = new Error('Network error');
        RestUtil.post.mockRejectedValue(error);

        await updateScanStatusToScheduledService(
            'org-123',
            'inst-456',
            'error',
            'repo-789',
            'repo-name'
        );

        expect(logger.error).toHaveBeenCalledWith(
            expect.stringContaining('Unexpected error calling complete-scan API'),
            error
        );
    });

    it('should handle non-Error exceptions gracefully', async () => {
        RestUtil.post.mockRejectedValue('String error');

        await updateScanStatusToScheduledService(
            'org-123',
            'inst-456',
            'error',
            'repo-789',
            'repo-name'
        );

        expect(logger.error).toHaveBeenCalledWith(
            expect.stringContaining('Unexpected error calling complete-scan API'),
            'String error'
        );
    });

    it('should construct correct API URL from config', async () => {
        const mockResponse = {
            status: HttpStatusCode.Ok,
            data: { status: HttpStatusCode.Ok }
        };

        RestUtil.post.mockResolvedValue(mockResponse);

        await updateScanStatusToScheduledService(
            'org-123',
            'inst-456',
            'success',
            'repo-789',
            'repo-name'
        );

        expect(RestUtil.post).toHaveBeenCalledWith(
            'https://api.example.com/api/scan/complete',
            expect.any(Object)
        );
    });

    it('should log unknown error message when data.message is missing', async () => {
        const mockResponse = {
            status: HttpStatusCode.BadRequest,
            data: {}
        };

        RestUtil.post.mockResolvedValue(mockResponse);

        await updateScanStatusToScheduledService(
            'org-123',
            'inst-456',
            'failure',
            'repo-789',
            'repo-name'
        );

        expect(logger.error).toHaveBeenCalledWith(
            expect.stringContaining('Unknown error')
        );
    });
});

describe('syncInstallationManager', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('should log successful API call when response status is 200', async () => {
        const mockResponse = {
            status: 200,
            data: {}
        };

        RestUtil.post.mockResolvedValue(mockResponse);

        await syncInstallationManager(
            'org-name',
            'org-123',
            'inst-456',
            'veracode-org-123',
            'veracode-user-456',
            'github'
        );

        expect(RestUtil.post).toHaveBeenCalledWith(
            'https://api.example.com/api/installation/sync',
            {
                scmNamespace: 'org-name',
                scmNamespaceId: 'org-123',
                installationId: 'inst-456',
                scmProvider: 'github',
                veracodeOrgId: 'veracode-org-123',
                veracodeUserId: 'veracode-user-456'
            }
        );

        expect(logger.info).toHaveBeenCalledWith(
            expect.stringContaining('Installation-manager API call successful')
        );
        expect(logger.error).not.toHaveBeenCalled();
    });

    it('should log error when response status is not 200', async () => {
        const mockResponse = {
            status: 400,
            data: {
                message: 'Invalid installation'
            }
        };

        RestUtil.post.mockResolvedValue(mockResponse);

        await syncInstallationManager(
            'org-name',
            'org-123',
            'inst-456',
            'veracode-org-123',
            'veracode-user-456',
            'github'
        );

        expect(logger.error).toHaveBeenCalledWith(
            expect.stringContaining('Installation-manager API call failed')
        );
    });

    it('should log error when data.message is missing', async () => {
        const mockResponse = {
            status: 500,
            data: {}
        };

        RestUtil.post.mockResolvedValue(mockResponse);

        await syncInstallationManager(
            'org-name',
            'org-123',
            'inst-456',
            'veracode-org-123',
            'veracode-user-456',
            'github'
        );

        expect(logger.error).toHaveBeenCalledWith(
            expect.stringContaining('Unknown error')
        );
    });

    it('should handle API call exception gracefully', async () => {
        const error = new Error('Connection timeout');
        RestUtil.post.mockRejectedValue(error);

        await syncInstallationManager(
            'org-name',
            'org-123',
            'inst-456',
            'veracode-org-123',
            'veracode-user-456',
            'github'
        );

        expect(logger.error).toHaveBeenCalledWith(
            expect.stringContaining('Unexpected error calling installation-manager API'),
            error
        );
    });

    it('should handle non-Error exceptions gracefully', async () => {
        RestUtil.post.mockRejectedValue('API error');

        await syncInstallationManager(
            'org-name',
            'org-123',
            'inst-456',
            'veracode-org-123',
            'veracode-user-456',
            'gitlab'
        );

        expect(logger.error).toHaveBeenCalledWith(
            expect.stringContaining('Unexpected error calling installation-manager API'),
            'API error'
        );
    });

    it('should construct correct API URL from config', async () => {
        const mockResponse = {
            status: 200,
            data: {}
        };

        RestUtil.post.mockResolvedValue(mockResponse);

        await syncInstallationManager(
            'org-name',
            'org-123',
            'inst-456',
            'veracode-org-123',
            'veracode-user-456',
            'bitbucket'
        );

        expect(RestUtil.post).toHaveBeenCalledWith(
            'https://api.example.com/api/installation/sync',
            expect.any(Object)
        );
    });

    it('should work with different SCM providers', async () => {
        const mockResponse = {
            status: 200,
            data: {}
        };

        RestUtil.post.mockResolvedValue(mockResponse);

        const providers = ['github', 'gitlab', 'bitbucket', 'azure'];

        for (const provider of providers) {
            jest.clearAllMocks();
            RestUtil.post.mockResolvedValue(mockResponse);

            await syncInstallationManager(
                'org-name',
                'org-123',
                'inst-456',
                'veracode-org-123',
                'veracode-user-456',
                provider
            );

            expect(RestUtil.post).toHaveBeenCalledWith(
                expect.any(String),
                expect.objectContaining({
                    scmProvider: provider
                })
            );
        }
    });

    it('should include all required fields in request body', async () => {
        const mockResponse = {
            status: 200,
            data: {}
        };

        RestUtil.post.mockResolvedValue(mockResponse);

        await syncInstallationManager(
            'org-name',
            'org-123',
            'inst-456',
            'veracode-org-123',
            'veracode-user-456',
            'github'
        );

        expect(RestUtil.post).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({
                scmNamespace: 'org-name',
                scmNamespaceId: 'org-123',
                installationId: 'inst-456',
                scmProvider: 'github',
                veracodeOrgId: 'veracode-org-123',
                veracodeUserId: 'veracode-user-456'
            })
        );
    });
});
