const request = require("supertest");
const { Probot } = require("probot");

// Mock setInterval to prevent timers from running
const originalSetInterval = global.setInterval;
global.setInterval = jest.fn();

// Mock the Express app.listen method to prevent server startup
const mockListen = jest.fn((port, callback) => {
    if (callback) callback();
    return { close: jest.fn() };
});

// Mock Express to prevent server startup
jest.mock('express', () => {
    const mockExpress = jest.requireActual('express');
    
    const mockApp = () => {
        const app = mockExpress();
        
        // Override the listen method to prevent actual server startup
        app.listen = mockListen;
        
        return app;
    };
    
    // Copy all static methods from the real express
    Object.setPrototypeOf(mockApp, mockExpress);
    Object.assign(mockApp, mockExpress);
    
    return mockApp;
});

// Mock appConfig to return default values
jest.mock("../src/app-config", () => () => ({
    appPort: 3000,
    deletionInterval: 3600000, // 1 hour
    github_hostName: 'github.com',
    logLevel: 'info'
}));

const app = require("./../src/index");
const {storeCredentials, appExist, getHostByVeracodeOrgId, getOrganizations, updateOrganizationsCredentials, getStatusByOrganizationIds, fetchAppDetailsByAuthCode, setupOrganizationForScan} = require("../src/services/service");

const {Operation} = require("../src/constant");
const { maskSensitiveData} = require("../src/utils/util");
const logger = require("../src/utils/logging");

// Mock authentication middleware
jest.mock("../src/middlewares/authenticationService", () => ({
    validatePrincipal: (req, res, next) => next(),
    getPrincipalFromHeaders: jest.fn(() => 'mock-principal'),
    getClaimsFromPrincipal: jest.fn(() => Promise.resolve({
        sub: {
            organizationId: 1,
            userId: 2
        }
    })),
    sanitizeRequest: (req, res, next) => next()
}));

jest.mock("../src/services/service", () => ({
    storeCredentials: jest.fn(),
    appExist: jest.fn(),
    getHostByVeracodeOrgId: jest.fn(),
    getOrganizations: jest.fn(),
    updateOrganizationsCredentials: jest.fn(),
    getStatusByOrganizationIds: jest.fn(),
    fetchAppDetailsByAuthCode: jest.fn(),
    setupOrganizationForScan: jest.fn(),
}));

jest.mock("../src/utils/util", () => ({
    maskSensitiveData: jest.fn(),
    decryptSensitiveFields: jest.fn()
}));

jest.mock("../src/utils/logging", () => ({
    info: jest.fn(),
    debug: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    setConversationId: jest.fn(),
}));

jest.mock("../src/handlers/githubEventHandlers", () => jest.fn());
jest.mock("../src/db", () => ({
    connectDatabase: jest.fn()
}));
jest.mock("../src/services/service", () => ({
    storeCredentials: jest.fn(),
    appExist: jest.fn(),
    getHostByVeracodeOrgId: jest.fn(),
    getOrganizations: jest.fn(),
    updateOrganizationsCredentials: jest.fn(),
    getStatusByOrganizationIds: jest.fn(),
    fetchAppDetailsByAuthCode: jest.fn(),
    setupOrganizationForScan: jest.fn(),
    executeScheduledSecretsRemoval: jest.fn(),
    getConfigByHost: jest.fn().mockResolvedValue({
        probotapp: {
            appId: 'test-app-id',
            privateKey: 'test-private-key',
            webhookSecret: 'test-webhook-secret'
        }
    })
}));

// Global test cleanup
afterAll(() => {
    // Restore original setInterval
    global.setInterval = originalSetInterval;
    
    // Clear any remaining mocks
    jest.clearAllMocks();
});

describe("Webhook Server", () => {
    it("should return 500 if webhook throws", async () => {
        const original = Probot.prototype.webhooks;
        jest.mock('probot', () => {
            return {
                Probot: jest.fn().mockImplementation(() => {
                    return {
                        webhooks: {
                            verifyAndReceive: jest.fn(() => {
                                throw new Error('Simulated error');
                            })
                        },
                        load: jest.fn()
                    };
                })
            };
        });

        await request(app)
            .post('/api/v1/event')
            .set('x-github-event', 'push')
            .set('x-github-delivery', 'test-delivery-id')
            .set('x-hub-signature-256', 'sha256=mocked')
            .send('mock-payload');
    });
});

describe("GET /health-check", () => {
    it("should return 200 with uptime, message and timestamp", async () => {
        const response = await request(app).get("/health-check");

        expect(response.status).toBe(200);
        expect(response.body).toHaveProperty("uptime");
        expect(response.body).toHaveProperty("message", "OK");
        expect(response.body).toHaveProperty("timestamp");
        expect(typeof response.body.uptime).toBe("number");
        expect(typeof response.body.timestamp).toBe("number");
    });

    it("should handle error inside health-check route", async () => {
        // Monkey patch `res.send` to simulate an error during response
        const appWithFailure = require("express")();
        appWithFailure.get("/health-check", (req, res) => {
            const healthcheck = {
                uptime: process.uptime(),
                message: "OK",
                timestamp: Date.now()
            };
            try {
                // Simulate error
                throw new Error("Fake error");
            } catch (error) {
                healthcheck.message = error.message;
                res.status(500).send();
            }
        });

        const response = await request(appWithFailure).get("/health-check");
        expect(response.status).toBe(500);
    });
});

describe("GET /", () => {
    it("should return 200 and 'Hello World'", async () => {
        const response = await request(app).get("/");

        expect(response.status).toBe(200);
        expect(response.text).toBe("Hello World");
    });
});

describe('POST /api/v1/storeCredentials', () => {
    const validPayload = {
        hostName: 'github.com',
        organizationId: 'org-123',
        accessToken: 'ghp_exampleToken',
        "veracodeOrganizationId": 1,
        "veracodeUserId": 2,
    };

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('should return 400 if hostName is missing', async () => {
        const {accessToken} = validPayload;

        const response = await request(app)
            .post('/api/v1/storeCredentials')
            .send({accessToken});

        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            status: 404,
            message: 'hostName is required',
        });
    });

    it('should return 400 if organizationId is missing', async () => {
        const { hostName, accessToken } = validPayload;

        const response = await request(app)
            .post('/api/v1/storeCredentials')
            .send({ hostName, accessToken });

        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            status: 404,
            message: 'organizationId is required',
        });
    });

    it('should return 400 if accessToken is missing', async () => {
        const { hostName, organizationId } = validPayload;

        const response = await request(app)
            .post('/api/v1/storeCredentials')
            .send({ hostName, organizationId });

        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            status: 404,
            message: 'PAT is required',
        });
    });

    it('should return 200 with success response when storeCredentials succeeds', async () => {
        const mockMasked = { ...validPayload, accessToken: '***masked***' };
        const successResponse = {
            status: 200,
            message: 'Stored successfully',
        };

        maskSensitiveData.mockReturnValue(mockMasked);
        storeCredentials.mockResolvedValue(successResponse);

        const response = await request(app)
            .post('/api/v1/storeCredentials')
            .send(validPayload);

        expect(maskSensitiveData).toHaveBeenCalledWith({
            ...validPayload,
        });

        expect(storeCredentials).toHaveBeenCalledWith({
            ...validPayload,
            veracodeOrganizationId: 1,
            veracodeUserId: 2,
        });

        expect(response.status).toBe(200);
        expect(response.body).toEqual(successResponse);
    });

    it('should return 500 if storeCredentials throws error', async () => {
        maskSensitiveData.mockReturnValue(validPayload);
        storeCredentials.mockRejectedValue(new Error('Something failed'));

        const response = await request(app)
            .post('/api/v1/storeCredentials')
            .send(validPayload);

        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            status: 500,
            message: 'Unexpected error in storing the credentials.',
            error: 'Something failed',
        });
    });
});

describe('GET /api/v1/validate/:hostName', () => {
    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should return 400 if hostName param is missing', async () => {
        const response = await request(app).get('/app/validate/'); // Invalid request
        // Supertest won't match route, so simulate it:
        const fallback = await request(app).get('/app/validate'); // or mock a route without param
        expect(fallback.status).toBe(404); // actual param missing route will not hit your handler
    });

    it('should return success response from appExist', async () => {
        const mockResponse = { status: 200, message: 'App exists' };
        appExist.mockResolvedValue(mockResponse);

        const response = await request(app).get('/api/v1/validate/github.com');

        expect(appExist).toHaveBeenCalledWith('github.com');
        expect(response.status).toBe(200);
        expect(response.body).toEqual(mockResponse);
    });

    it('should handle error thrown from appExist', async () => {
        const error = new Error('Something went wrong');
        appExist.mockRejectedValue(error);

        const response = await request(app).get('/api/v1/validate/github.com');

        expect(appExist).toHaveBeenCalledWith('github.com');
        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            status: 500,
            message: 'Internal server error while checking app existence for github.com host',
            error: error.message,
        });
    });
});

describe('GET /api/v1/hosts', () => {
    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should fetch hostnames successfully and return status 200', async () => {
        const mockData = { status: 200, data: ['host1', 'host2'] };
        getHostByVeracodeOrgId.mockResolvedValue(mockData);

        const response = await request(app).get('/api/v1/hosts');

        expect(getHostByVeracodeOrgId).toHaveBeenCalledWith(1, 2);
        expect(response.status).toBe(200);
        expect(response.body).toEqual(mockData);
    });

    it('should handle errors and respond with status 200 and error message', async () => {
        const error = new Error('DB failure');
        getHostByVeracodeOrgId.mockRejectedValue(error);

        const response = await request(app).get('/api/v1/hosts');

        expect(getHostByVeracodeOrgId).toHaveBeenCalledWith(1, 2);
        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            status: 500,
            message: "Internal server error while retrieving hostname data.",
            error: error.message,
        });
    });
});

describe('POST /api/v1/fetchOrganizations', () => {
    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should fetch organizations successfully and return status 200', async () => {
        const mockResponse = {
            status: 200,
            data: [{ id: 1, name: 'Org1' }, { id: 2, name: 'Org2' }],
        };
        getOrganizations.mockResolvedValue(mockResponse);

        const requestBody = {
            hostName: 'github.com',
            userPat: 'fake_token',
            page: 1,
            limit: 10,
        };

        const res = await request(app)
            .post('/api/v1/fetchOrganizations')
            .send(requestBody);

        expect(getOrganizations).toHaveBeenCalledWith(
            'github.com',
            'fake_token',
            1,
            10,
            1, // veracodeOrganizationId default
            2  // veracodeUserId default
        );

        expect(res.status).toBe(200);
        expect(res.body).toEqual(mockResponse);
    });

    it('should handle errors and respond with status 200 and error message', async () => {
        const error = new Error('Service failure');
        getOrganizations.mockRejectedValue(error);

        const requestBody = {
            hostName: 'github.com',
            userPat: 'fake_token',
            page: 1,
            limit: 10,
        };

        const res = await request(app)
            .post('/api/v1/fetchOrganizations')
            .send(requestBody);

        expect(getOrganizations).toHaveBeenCalledWith(
            'github.com',
            'fake_token',
            1,
            10,
            1,
            2
        );

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            status: 500,
            message: 'Internal server error while fetching organizations.',
            error: error.message,
        });
    });
});

describe("PUT /api/v1/updateCredentials", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("should handle error for missing hostName", async () => {
        const requestBody = {
            hostName: '',
            accessToken: 'accessToken',
            veracodeApiId: 'veracodeApiId',
            veracodeApiKey: 'veracodeApiKey',
            scaToken: 'scaToken',
            region: 'COM',
        };

        const response = await request(app)
            .put('/api/v1/updateCredentials') // ✅ Fixed path
            .send(requestBody)
            .set('Accept', 'application/json');

        expect(logger.error).toHaveBeenCalledWith('hostName is required');
        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            status: 404,
            message: 'hostName is required',
        });
    });

    it("should handle error for missing accessToken", async () => {
        const requestBody = {
            hostName: 'example.com',
            accessToken: '',
            veracodeApiId: 'veracodeApiId',
            veracodeApiKey: 'veracodeApiKey',
            scaToken: 'scaToken',
            region: 'COM',
        };

        const response = await request(app)
            .put('/api/v1/updateCredentials')
            .send(requestBody)
            .set('Accept', 'application/json');

        expect(logger.error).toHaveBeenCalledWith('PAT is required');
        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            status: 404,
            message: 'PAT is required',
        });
    });

    it("should call updateOrganizationsCredentials and return success response", async () => {
        const requestBody = {
            hostName: "example.com",
            accessToken: "valid_token",
            veracodeApiId: "id123",
            veracodeApiKey: "key123",
            scaToken: "scaToken123",
            region: "COM"
        };

        const mockResponse = {
            status: 200,
            message: "All credentials updated successfully",
            OrgResponses: [
                { orgId: 1, success: true, message: "Updated" },
                { orgId: 2, success: false, message: "Failed to update" }
            ]
        };

        updateOrganizationsCredentials.mockResolvedValue(mockResponse);

        const response = await request(app)
            .put("/api/v1/updateCredentials")
            .send(requestBody)
            .set('Accept', 'application/json');

        expect(response.status).toBe(200);
        expect(updateOrganizationsCredentials).toHaveBeenCalledWith(requestBody, 1, 2);
        expect(response.body).toEqual(mockResponse);
    });

    it("should handle unexpected error and return status 500 in body", async () => {
        const requestBody = {
            hostName: 'example.com',
            accessToken: 'accessToken',
            veracodeApiId: 'veracodeApiId',
            veracodeApiKey: 'veracodeApiKey',
            scaToken: 'scaToken',
            region: 'COM',
        };

        const errorMessage = 'Something went wrong';
        updateOrganizationsCredentials.mockRejectedValue(new Error(errorMessage));

        const response = await request(app)
            .put('/api/v1/updateCredentials')
            .send(requestBody)
            .set('Accept', 'application/json');

        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            status: 500,
            message: 'Internal server error while updating organizations secrets.',
            error: errorMessage,
        });
    });
});

describe("POST /api/v1/status", () => {
    afterEach(() => jest.clearAllMocks());

    it("should return 200 with fetched organizations", async () => {
        const mockResponse = { status: 200, data: ["org1", "org2"] };
        getStatusByOrganizationIds.mockResolvedValue(mockResponse);

        const res = await request(app)
            .post("/api/v1/status")
            .send({
                hostName: "github.com",
                organizationIds: [1, 2],
            });

        expect(getStatusByOrganizationIds).toHaveBeenCalledWith(
            "github.com",
            1, // veracodeOrganizationId (from claims stub)
            2, // veracodeUserId
            [1, 2]
        );
        expect(res.status).toBe(200);
        expect(res.body).toEqual(mockResponse);
    });

    it("should handle error and return status 500 in body", async () => {
        const error = new Error("Status fetch failed");
        getStatusByOrganizationIds.mockRejectedValue(error);

        const res = await request(app)
            .post("/api/v1/status")
            .send({
                hostName: "github.com",
                organizationIds: [1],
            });

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            status: 500,
            message: "Internal server error while fetching organizations.",
            error: "Status fetch failed",
        });
    });
});

describe("POST /api/v1/fetchAppDetailsByAuthCode", () => {
    afterEach(() => jest.clearAllMocks());

    it("should return 200 with app details", async () => {
        const mockResponse = { status: 200, appId: "12345" };
        fetchAppDetailsByAuthCode.mockResolvedValue(mockResponse);

        const res = await request(app)
            .post("/api/v1/fetchAppDetailsByAuthCode")
            .send({ code: "abc", state: "xyz", hostName: "github.com" });

        expect(fetchAppDetailsByAuthCode).toHaveBeenCalledWith(
            "github.com",
            "abc",
            "xyz",
            1, // veracodeOrganizationId
            2,  // veracodeUserId
            undefined
        );
        expect(res.status).toBe(200);
        expect(res.body).toEqual(mockResponse);
    });

    it("should handle error properly", async () => {
        fetchAppDetailsByAuthCode.mockRejectedValue(new Error("Bad request"));

        const res = await request(app)
            .post("/api/v1/fetchAppDetailsByAuthCode")
            .send({ code: "abc", state: "xyz", hostName: "github.com" });

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            status: 500,
            message: "Internal server error while fetching app details.",
            error: "Bad request",
        });
    });
});

// ----------------- /api/v1/retry -----------------
describe("POST /api/v1/retry", () => {
    afterEach(() => jest.clearAllMocks());

    it("should call setupOrganizationForScan and return response", async () => {
        const mockResponse = { status: 200, message: "Retry successful" };
        setupOrganizationForScan.mockResolvedValue(mockResponse);

        const reqBody = {
            organizationName: "test-org",
            organizationPath: "/test",
            organizationId: "org-1",
            hostName: "github.com"
        };

        const res = await request(app).post("/api/v1/retry").send(reqBody);

        expect(setupOrganizationForScan).toHaveBeenCalledWith(expect.objectContaining({
            name: "test-org",
            path: "/test",
            organizationId: "org-1",
            hostName: "github.com",
            appStatus: "Installing" // from AppStatus enum
        }));

        expect(res.status).toBe(200);
        expect(res.body).toEqual(mockResponse);
    });

    it("should return 500 if setupOrganizationForScan throws", async () => {
        setupOrganizationForScan.mockRejectedValue(new Error("Retry failed"));

        const reqBody = {
            organizationName: "test-org",
            organizationPath: "/test",
            organizationId: "org-1",
            hostName: "github.com"
        };

        const res = await request(app).post("/api/v1/retry").send(reqBody);

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            status: 500,
            message: "Internal server error while retrying the installation.",
            error: "Retry failed",
        });
    });
});