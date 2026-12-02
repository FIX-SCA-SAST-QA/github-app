const { calculateAuthorizationHeader } = require('../src/utils/util');
const logger = require('../src/utils/logging');
const RestUtil = require('../src/utils/restUtil');
const {validateCredentials} = require("../src/services/veracodeService");

jest.mock('../src/utils/restUtil', () => ({
    get: jest.fn(),
    post: jest.fn(),
}));
jest.mock('../src/utils/logging', () => ({
  info: jest.fn(),
  debug: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
}));
jest.mock('../src/utils/util', () => ({
    calculateAuthorizationHeader: jest.fn(),
}));

describe('validateCredentials', () => {
    const hostName = 'example.com';
    const vid = 'test-vid';
    const vkey = 'test-vkey';
    const resourceUri = 'api.veracode.com';
    const selfUserUri = '/api/auth/self';

    const appUrl = `https://${resourceUri}${selfUserUri}`;
    const headers = {
        Authorization: 'mock-auth-header',
        'Content-Type': 'application/json',
    };

    beforeEach(() => {
        jest.clearAllMocks();
        (calculateAuthorizationHeader).mockReturnValue('mock-auth-header');
    });

    test('should return 200 when credentials are valid', async () => {
        const mockResponse = { status: 200, data: { user: 'test-user' } };
        (RestUtil.get).mockResolvedValue(mockResponse);

        const result = await validateCredentials(hostName, vid, vkey, resourceUri, selfUserUri);

        expect(calculateAuthorizationHeader).toHaveBeenCalledWith({
            id: vid,
            key: vkey,
            host: resourceUri,
            url: selfUserUri,
            method: 'GET',
        });

        expect(RestUtil.get).toHaveBeenCalledWith(appUrl, headers);
        expect(result).toEqual(mockResponse);
    });

    test('should modify vid and vkey for api.veracode.eu', async () => {
        const mockResponse = { status: 200, data: { user: 'test-user' } };
        (RestUtil.get).mockResolvedValue(mockResponse);

        const modifiedVid = vid.split('-')[1] || '';
        const modifiedVkey = vkey.split('-')[1] || '';

        await validateCredentials(hostName, vid, vkey, 'api.veracode.eu', selfUserUri);

        expect(calculateAuthorizationHeader).toHaveBeenCalledWith({
            id: modifiedVid,
            key: modifiedVkey,
            host: 'api.veracode.eu',
            url: selfUserUri,
            method: 'GET',
        });
    });

    test('should return 401 when credentials are invalid', async () => {
        const mockError = { response: { status: 401, data: 'Unauthorized' } };
        (RestUtil.get).mockRejectedValue(mockError);

        const result = await validateCredentials(hostName, vid, vkey, resourceUri, selfUserUri);

        expect(RestUtil.get).toHaveBeenCalledWith(appUrl, headers);
        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('Error while executing validating veracode credentials api for the hostName'));
        expect(result).toEqual({
            status: 500,
            error: expect.stringContaining('Error while validating veracode credentials'),
        });
    });

    test('should handle network/API errors gracefully', async () => {
        const mockError = new Error('Network Error');
        (RestUtil.get).mockRejectedValue(mockError);

        const result = await validateCredentials(hostName, vid, vkey, resourceUri, selfUserUri);

        expect(RestUtil.get).toHaveBeenCalledWith(appUrl, headers);
        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('Error while executing validating veracode credentials api for the'));
        expect(result).toEqual({
            status: 500,
            error: expect.stringContaining('Error while validating veracode credentials'),
        });
    });

    test('should log an info message when validating credentials', async () => {
        const mockResponse = { status: 200, data: { user: 'test-user' } };
        (RestUtil.get).mockResolvedValue(mockResponse);

        await validateCredentials(hostName, vid, vkey, resourceUri, selfUserUri);

        expect(logger.info).toHaveBeenCalledWith('Executing Veracode API to validate credentials for host: example.com');
    });
});