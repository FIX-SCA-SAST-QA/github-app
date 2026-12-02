const {validateVeracodeCredentials, getConfigByHost} = require("../../src/services/service");
const {validateCredentials} = require("../../src/services/veracodeService");
const {get, set} = require("../../src/utils/probotConfigCache");
const logger = require('../../src/utils/logging');
const {fetchProbotAppDetailsByHostName, fetchSecretsByHostName} = require("../../src/services/dbServices");
const Region = {
    EU: 'EU',
    US: 'US',
    COM: 'COM'
};

jest.mock('../../src/services/veracodeService', () => ({
    validateCredentials: jest.fn(),
}));

jest.mock('../../src/utils/logging', () => ({
    info: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
}));

describe('validateVeracodeCredentials', () => {
    const baseParams = {
        hostName: 'test-host',
        veracodeApiId: 'fake-id',
        veracodeApiKey: 'fake-key',
        region: Region.US
    };

    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('should return valid if credentials are valid and not expired', async () => {
        validateCredentials.mockResolvedValue({
            status: 200,
            data: {
                api_credentials: {
                    expiration_ts: new Date(Date.now() + 100000).toISOString(), // future date
                }
            }
        });

        const result = await validateVeracodeCredentials(...Object.values(baseParams));

        expect(result).toEqual({
            status: 200,
            message: 'Veracode credentials are valid'
        });
    });

    test('should return expired if expiration date is in the past', async () => {
        validateCredentials.mockResolvedValue({
            status: 200,
            data: {
                api_credentials: {
                    expiration_ts: new Date(Date.now() - 100000).toISOString(), // past date
                }
            }
        });

        const result = await validateVeracodeCredentials(...Object.values(baseParams));

        expect(result).toEqual({
            status: 401,
            message: 'Veracode credentials are expired'
        });
    });

    test('should handle 401 response (invalid credentials)', async () => {
        validateCredentials.mockResolvedValue({status: 401});

        const result = await validateVeracodeCredentials(...Object.values(baseParams));

        expect(result).toEqual({
            status: 401,
            message: 'Veracode credentials are not valid for organization'
        });
    });

    test('should return error for unexpected response status', async () => {
        validateCredentials.mockResolvedValue({
            status: 500,
            error: 'Internal server error'
        });

        const result = await validateVeracodeCredentials(...Object.values(baseParams));

        expect(result).toEqual({
            status: 500,
            message: 'Unexpected response from Veracode API while validating veracode credentials.',
            error: 'Internal server error'
        });
    });

    test('should handle missing expiration_ts gracefully', async () => {
        validateCredentials.mockResolvedValue({
            status: 200,
            data: {
                api_credentials: {}
            }
        });

        const result = await validateVeracodeCredentials(...Object.values(baseParams));

        expect(result).toEqual({
            status: 200,
            message: 'Veracode credentials are valid'
        });
    });
});

describe('getConfigByHost', () => {
    const hostName = 'example.com';
    const mockConfig = { appId: 1234 };

    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('should return null for invalid hostName (empty)', async () => {
        const result = await getConfigByHost('');
        expect(logger.error).toHaveBeenCalledWith('Invalid hostName provided: ');
        expect(result).toBeNull();
    });

    test('should return null for invalid hostName (non-string)', async () => {
        const result = await getConfigByHost(123);
        expect(logger.error).toHaveBeenCalledWith('Invalid hostName provided: 123');
        expect(result).toBeNull();
    });
});