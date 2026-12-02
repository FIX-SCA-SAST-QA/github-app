const {
    probotAppExist,
    getPublicKey,
    createOrUpdateSecret,
    createVeracodeRepo,
    fetchOrganizations
} = require('../src/services/githubService'); // adjust path
const RestUtil = require('../src/utils/restUtil'); // or wherever RestUtil.get is
const {HttpStatusCode} = require('axios');
const logger = require("../src/utils/logging");
const {getApiPathByHostName} = require("../src/utils/util");

jest.mock("../src/utils/logging", () => ({
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
}));

jest.mock('../src/utils/restUtil', () => ({
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn()
}));

jest.mock('../src/utils/util', () => ({
    getApiPathByHostName: jest.fn().mockReturnValue('api.github.com'),
}));


describe('probotAppExist', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('should return an error if hostName is missing or not a string', async () => {
        const result = await probotAppExist(null, 'validJwt');
        expect(logger.error).toHaveBeenCalledWith('Invalid or missing hostName.');
        expect(result).toEqual({
            status: HttpStatusCode.NotFound,
            error: 'HostName is required and must be a string.',
        });
    });

    it('should return an error if jwtToken is missing or not a string', async () => {
        const result = await probotAppExist('validHostName', null);
        expect(logger.error).toHaveBeenCalledWith('Missing or invalid JWT token.');
        expect(result).toEqual({
            status: HttpStatusCode.BadRequest,
            error: 'JWT token is required and must be a string.',
        });
    });

    it('should return an error if no data is returned from the API', async () => {
        RestUtil.get.mockResolvedValue({});

        const result = await probotAppExist('validHostName', 'validJwt');
        expect(logger.error).toHaveBeenCalledWith('No data returned from https://api.github.com/app');
        expect(result).toEqual({
            status: HttpStatusCode.NoContent,
            error: 'Empty response from GitHub API.',
        });
    });

    it('should return success if the app is associated with hostName', async () => {
        RestUtil.get.mockResolvedValue({
            status: HttpStatusCode.Ok,
            data: {},
        });

        const result = await probotAppExist('validHostName', 'validJwt');
        expect(logger.info).toHaveBeenCalledWith('Executing https://api.github.com/app to verify probot app is associated with hostName: validHostName or not.');
        expect(logger.info).toHaveBeenCalledWith('Probot app is associated with hostName: validHostName');
        expect(result).toEqual({
            status: HttpStatusCode.Ok,
            message: 'Probot app is associated with hostName: validHostName',
        });
    });

    it('should return not found if the app is not associated with hostName', async () => {
        RestUtil.get.mockResolvedValue({
            status: HttpStatusCode.NotFound,
            data: {},
        });

        const result = await probotAppExist('validHostName', 'validJwt');
        expect(logger.info).toHaveBeenCalledWith('Probot app is not associated with hostName: validHostName');
        expect(result).toEqual({
            status: HttpStatusCode.NotFound,
            message: 'Probot app is not associated with hostName: validHostName',
        });
    });

    it('should return unauthorized if the token is invalid or expired', async () => {
        RestUtil.get.mockResolvedValue({
            status: HttpStatusCode.Unauthorized,
            data: {},
        });

        const result = await probotAppExist('validHostName', 'validJwt');
        expect(logger.warn).toHaveBeenCalledWith('Unauthorized access when checking app on hostName: validHostName');
        expect(result).toEqual({
            status: HttpStatusCode.Unauthorized,
            message: 'Unauthorized: Invalid or expired token.',
        });
    });

    it('should return unexpected status if an unexpected response is received', async () => {
        RestUtil.get.mockResolvedValue({
            status: HttpStatusCode.ServiceUnavailable,
            data: {},
        });

        const result = await probotAppExist('validHostName', 'validJwt');
        expect(logger.warn).toHaveBeenCalledWith('Unexpected status 503 received from https://api.github.com/app');
        expect(result).toEqual({
            status: HttpStatusCode.ServiceUnavailable,
            message: 'Unexpected response status: 503',
        });
    });

    it('should return an error if there is an unexpected error', async () => {
        RestUtil.get.mockRejectedValue({response: {status: 500, data: {message: 'Internal Server Error'}}});

        const result = await probotAppExist('validHostName', 'validJwt');
        expect(logger.error).toHaveBeenCalledWith('Failed to verify app on validHostName: GitHub API responded with status 500: {"message":"Internal Server Error"}');
        expect(result).toEqual({
            status: 500,
            error: 'GitHub API responded with status 500: {"message":"Internal Server Error"}',
        });
    });

    it('should return an error if there is no response received', async () => {
        RestUtil.get.mockRejectedValue({request: 'No response received from GitHub API for host validHostName'});

        const result = await probotAppExist('validHostName', 'validJwt');
        expect(logger.error).toHaveBeenCalledWith('Failed to verify app on validHostName: No response received from GitHub API for host validHostName');
        expect(result).toEqual({
            status: 500,
            error: 'No response received from GitHub API for host validHostName',
        });
    });
});

describe('getPublicKey', () => {
    const apiHostName = 'api.github.com';
    const hostName = 'github.com';
    const token = 'token123';
    const org = 'testOrg';
    const repo = 'testRepo';

    const apiPath = 'api.github.com';
    const buildUrl = () => `https://${apiPath}/repos/${org}/${repo}/actions/secrets/public-key`;
    beforeEach(() => {
        jest.clearAllMocks();
        getApiPathByHostName.mockReturnValue(apiPath);
    });

    it('should return public key data when status is OK', async () => {
        const mockData = {key: 'abc123', key_id: 'xyz'};
        RestUtil.get.mockResolvedValue({status: HttpStatusCode.Ok, data: mockData});

        const result = await getPublicKey(hostName, token, org, repo);

        expect(RestUtil.get).toHaveBeenCalledWith(buildUrl(), expect.objectContaining({
            Authorization: `Bearer ${token}`,
        }));
        expect(result).toEqual({
            status: HttpStatusCode.Ok,
            data: mockData,
            message: expect.stringContaining('Public key successfully retrieved')
        });
        expect(logger.info).toHaveBeenCalled();
    });

    it('should return 401 Unauthorized response', async () => {
        RestUtil.get.mockResolvedValue({status: HttpStatusCode.Unauthorized});

        const result = await getPublicKey(hostName, token, org, repo);

        expect(result.status).toBe(HttpStatusCode.Unauthorized);
        expect(result.message).toMatch(/Unauthorized access/);
        expect(result.data).toBeNull();
        expect(logger.error).toHaveBeenCalled();
    });

    it('should return 403 Forbidden response', async () => {
        RestUtil.get.mockResolvedValue({status: HttpStatusCode.Forbidden});

        const result = await getPublicKey(hostName, token, org, repo);

        expect(result.status).toBe(HttpStatusCode.Forbidden);
        expect(result.message).toMatch(/Insufficient permissions/);
        expect(result.data).toBeNull();
        expect(logger.error).toHaveBeenCalled();
    });

    it('should return 404 Not Found response', async () => {
        RestUtil.get.mockResolvedValue({status: HttpStatusCode.NotFound});

        const result = await getPublicKey(hostName, token, org, repo);

        expect(result.status).toBe(HttpStatusCode.NotFound);
        expect(result.message).toMatch(/not found/);
        expect(result.data).toBeNull();
        expect(logger.error).toHaveBeenCalled();
    });

    it('should return unexpected error for unknown status', async () => {
        RestUtil.get.mockResolvedValue({status: 500, data: {error: 'Server crash'}});

        const result = await getPublicKey(hostName, token, org, repo);

        expect(result.status).toBe(500);
        expect(result.message).toMatch(/Unexpected error/);
        expect(result.data).toBeNull();
        expect(logger.error).toHaveBeenCalled();
    });
});

describe('createOrUpdateSecret', () => {
    const apiHostName = 'api.github.com';
    const hostName = 'github.com';
    const token = 'test-token';
    const org = 'test-org';
    const repo = 'test-repo';
    const encryptedValue = 'encrypted123';
    const publicKeyId = 'key-id';
    const secretName = 'MY_SECRET';

    const headers = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json'
    };

    const url = `https://${apiHostName}/repos/${org}/${repo}/actions/secrets/${secretName}`;
    const data = {
        encrypted_value: encryptedValue,
        key_id: publicKeyId
    };

    beforeEach(() => {
        jest.clearAllMocks();
    });
    const apiPath = 'api.github.com';
    const buildUrl = () => `https://${apiPath}/repos/${org}/${repo}/actions/secrets/public-key`;
    beforeEach(() => {
        jest.clearAllMocks();
        getApiPathByHostName.mockReturnValue(apiPath);
    });

    it('should return success on status 201', async () => {
        RestUtil.put.mockResolvedValue({status: HttpStatusCode.Created});

        const result = await createOrUpdateSecret(hostName, token, org, repo, encryptedValue, publicKeyId, secretName);

        expect(RestUtil.put).toHaveBeenCalledWith(url, data, headers);
        expect(result.status).toBe(HttpStatusCode.Created);
        expect(result.message).toMatch(/successfully uploaded/i);
        expect(logger.info).toHaveBeenCalled();
    });

    it('should return success on status 204', async () => {
        RestUtil.put.mockResolvedValue({status: HttpStatusCode.NoContent});

        const result = await createOrUpdateSecret(hostName, token, org, repo, encryptedValue, publicKeyId, secretName);

        expect(result.status).toBe(HttpStatusCode.NoContent);
        expect(logger.info).toHaveBeenCalled();
    });

    it('should handle 401 Unauthorized', async () => {
        RestUtil.put.mockResolvedValue({status: HttpStatusCode.Unauthorized});

        const result = await createOrUpdateSecret(apiHostName, hostName, token, org, repo, encryptedValue, publicKeyId, secretName);

        expect(result.status).toBe(HttpStatusCode.Unauthorized);
        expect(result.message).toMatch(/unauthorized access/i);
        expect(logger.error).toHaveBeenCalled();
    });

    it('should handle 403 Forbidden', async () => {
        RestUtil.put.mockResolvedValue({status: HttpStatusCode.Forbidden});

        const result = await createOrUpdateSecret(apiHostName, hostName, token, org, repo, encryptedValue, publicKeyId, secretName);

        expect(result.status).toBe(HttpStatusCode.Forbidden);
        expect(result.message).toMatch(/insufficient permissions/i);
        expect(logger.error).toHaveBeenCalled();
    });

    it('should handle 404 Not Found', async () => {
        RestUtil.put.mockResolvedValue({status: HttpStatusCode.NotFound});

        const result = await createOrUpdateSecret(apiHostName, hostName, token, org, repo, encryptedValue, publicKeyId, secretName);

        expect(result.status).toBe(HttpStatusCode.NotFound);
        expect(result.message).toMatch(/not found/i);
        expect(logger.error).toHaveBeenCalled();
    });

    it('should handle unexpected response status', async () => {
        RestUtil.put.mockResolvedValue({status: 418, data: {error: 'I’m a teapot'}});

        const result = await createOrUpdateSecret(apiHostName, hostName, token, org, repo, encryptedValue, publicKeyId, secretName);

        expect(result.status).toBe(418);
        expect(result.message).toContain('Unexpected error');
        expect(logger.error).toHaveBeenCalled();
    });

    it('should handle thrown errors', async () => {
        RestUtil.put.mockRejectedValue(new Error('Network error'));

        const result = await createOrUpdateSecret(apiHostName, hostName, token, org, repo, encryptedValue, publicKeyId, secretName);

        expect(result.status).toBe(HttpStatusCode.InternalServerError);
        expect(result.error).toMatch(/unexpected error/i);
        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('Network error'));
    });
});


describe('createVeracodeRepo', () => {
    const hostName = 'github.mycompany.com';
    const token = 'mockToken';
    const orgName = 'mockOrg';
    const repoName = 'mockRepo';

    beforeEach(() => {
        jest.resetAllMocks();
        getApiPathByHostName.mockReturnValue('github.mycompany.com/api/v3');
    });

    it('should create repository successfully', async () => {
        RestUtil.post.mockResolvedValue({
            status: HttpStatusCode.Created,
            data: { id: 123, name: repoName }
        });

        const res = await createVeracodeRepo(hostName, token, orgName, repoName);
        expect(res).toEqual({
            status: HttpStatusCode.Created,
            data: { id: 123, name: repoName },
            message: `Repository '${repoName}' successfully created.`,
        });
    });

    it('should return already exists message if repo already exists', async () => {
        RestUtil.post.mockResolvedValue({
            status: HttpStatusCode.UnprocessableEntity,
            data: {
                errors: [
                    { message: 'name already exists' }
                ]
            }
        });

        const res = await createVeracodeRepo(hostName, token, orgName, repoName);
        expect(res).toEqual({
            status: HttpStatusCode.UnprocessableEntity,
            data: null,
            message: `Repository '${repoName}' already exists in organization '${orgName}'.`,
        });
    });

    it('should handle unauthorized error', async () => {
        RestUtil.post.mockResolvedValue({
            status: HttpStatusCode.Unauthorized,
            data: null
        });

        const res = await createVeracodeRepo(hostName, token, orgName, repoName);
        expect(res).toEqual({
            status: HttpStatusCode.Unauthorized,
            data: null,
            message: `Unauthorized access while creating repository '${repoName}' in organization '${orgName}'`,
        });
    });

    it('should handle forbidden error', async () => {
        RestUtil.post.mockResolvedValue({
            status: HttpStatusCode.Forbidden,
            data: null
        });

        const res = await createVeracodeRepo(hostName, token, orgName, repoName);
        expect(res).toEqual({
            status: HttpStatusCode.Forbidden,
            data: null,
            message: `Insufficient permissions to create repository '${repoName}' in organization '${orgName}'`,
        });
    });

    it('should handle not found error', async () => {
        RestUtil.post.mockResolvedValue({
            status: HttpStatusCode.NotFound,
            data: null
        });

        const res = await createVeracodeRepo(hostName, token, orgName, repoName);
        expect(res).toEqual({
            status: HttpStatusCode.NotFound,
            data: null,
            message: `Organization '${orgName}' not found on host '${hostName}' while creating repository '${repoName}'`,
        });
    });

    it('should handle unexpected status code', async () => {
        RestUtil.post.mockResolvedValue({
            status: 418,
            data: { message: 'I am a teapot' }
        });

        const res = await createVeracodeRepo(hostName, token, orgName, repoName);
        expect(res.status).toBe(418);
        expect(res.data).toBeNull();
        expect(res.error).toContain('Unexpected error');
    });

    it('should catch and return error when RestUtil throws', async () => {
        RestUtil.post.mockRejectedValue(new Error('Network failure'));

        const res = await createVeracodeRepo(hostName, token, orgName, repoName);
        expect(res).toEqual({
            status: 500,
            data: null,
            error: 'Network failure',
        });
    });
});

describe('fetchOrganizations', () => {
    const hostname = 'github.example.com';
    const token = 'mock-token';
    const page = 1;
    const limit = 5;

    beforeEach(() => {
        jest.resetAllMocks();
        getApiPathByHostName.mockReturnValue('github.example.com/api/v3');
    });

    it('should return organizations on successful fetch (status 200)', async () => {
        const mockData = [{ id: 1, login: 'org1' }];
        RestUtil.get.mockResolvedValue({
            status: HttpStatusCode.Ok,
            data: mockData,
            headers: {
                link: '<https://api.github.com/user/orgs?page=2>; rel="next"'
            }
        });

        const result = await fetchOrganizations(hostname, token, page, limit);

        expect(RestUtil.get).toHaveBeenCalledWith(
            `https://github.example.com/api/v3/user/orgs?per_page=${limit}&page=${page}`,
            {
                Authorization: `Bearer ${token}`,
                Accept: 'application/vnd.github+json',
            }
        );
        expect(result).toEqual({
            status: HttpStatusCode.Ok,
            data: mockData,
            hasNextPage: true
        });
    });

    it('should handle Unauthorized error (401)', async () => {
        RestUtil.get.mockResolvedValue({
            status: HttpStatusCode.Unauthorized,
            data: null,
        });

        const result = await fetchOrganizations(hostname, token, page, limit);

        expect(result).toEqual({
            status: HttpStatusCode.Unauthorized,
            message: `Unauthorized access while fetching orgs for the hostname ${hostname}`,
        });
    });

    it('should handle Forbidden error (403)', async () => {
        RestUtil.get.mockResolvedValue({
            status: HttpStatusCode.Forbidden,
            data: null,
        });

        const result = await fetchOrganizations(hostname, token, page, limit);

        expect(result).toEqual({
            status: HttpStatusCode.Forbidden,
            message: `Insufficient permissions while fetching orgs for the hostname ${hostname}`,
        });
    });

    it('should handle unexpected status codes', async () => {
        RestUtil.get.mockResolvedValue({
            status: 500,
            message: 'Internal Server Error',
            error: 'Server crashed',
        });

        const result = await fetchOrganizations(hostname, token, page, limit);

        expect(result).toEqual({
            status: 500,
            message: 'Internal Server Error',
            error: 'Server crashed',
        });
    });

    it('should handle thrown exceptions gracefully', async () => {
        RestUtil.get.mockRejectedValue(new Error('Network failure'));

        const result = await fetchOrganizations(hostname, token, page, limit);

        expect(result).toEqual({
            status: HttpStatusCode.InternalServerError,
            error: `Error while fetching the organizations for the hostname ${hostname}`,
        });
    });
});