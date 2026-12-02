const {
    upsertHost, insertProbotAppDetails, insertSecretData, fetchProbotAppDetailsByHostName, fetchSecretsByHostName,
    upsertOrganization, fetchGhesHostByVeracodeOrgId, fetchOrganizationDetails, fetchOrganizationDetailsById, removeSecretsByUpdatedDate
} = require('../src/services/dbServices');
const {AppDataSource} = require('../src/db');
const {v4: uuidv4} = require('uuid');
const logger = require('../src/utils/logging');
const {encryptSensitiveFields, decryptSensitiveFields} = require('../src/utils/util');
const Host = require("../src/entities/host.entity");
const ProbotApp = require("../src/entities/probotapp.entity");
const Secret = require("../src/entities/secret.entity");
const Organization = require("../src/entities/organization.entity");
const {In, LessThan} = require("typeorm");
const {Status} = require("../src/constant");

jest.mock('typeorm', () => ({
    ...jest.requireActual('typeorm'),
    LessThan: jest.fn(),
}));

jest.mock('../src/utils/logging', () => ({
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
}));

jest.mock('../src/utils/util', () => ({
    encryptSensitiveFields: jest.fn(),
    decryptSensitiveFields: jest.fn(),
    removeNullAndUndefined: jest.fn((obj) => obj),
}));

jest.mock('../src/app-config', () => jest.fn(() => ({
    github_hostName: 'github.com'
})));

jest.mock('../src/db', () => ({
    AppDataSource: {
        transaction: jest.fn((cb) => cb()),
        getRepository: jest.fn(() => ({
            findOne: jest.fn(),
            merge: jest.fn(),
            create: jest.fn(),
            save: jest.fn(),
        })),
    },
}));

describe('upsertHost', () => {
    let mockTransactionManager;
    let mockHostRepo;

    beforeEach(() => {
        mockHostRepo = {
            findOne: jest.fn(),
            merge: jest.fn(),
            create: jest.fn(),
            save: jest.fn(),
        };

        mockTransactionManager = {
            getRepository: jest.fn().mockReturnValue(mockHostRepo),
        };

        jest.spyOn(AppDataSource, 'transaction').mockImplementation(async (callback) => {
            return callback(mockTransactionManager);
        });

        jest.clearAllMocks();
    });

    it('throws error if hostName or name is missing', async () => {
        await expect(upsertHost({})).rejects.toThrow("Host name is required");
    });

    it('updates existing host if found', async () => {
        const data = {hostName: 'example.com', region: 'US', veracodeOrganizationId: 123};
        const existingHost = {id: 1, name: 'example.com', status: Status.Active};
        const mergePayload = {
            type: 'ghes',
            region: 'US',
            apiUrl: undefined,
            version: undefined,
            veracodeOrganizationId: 123,
            veracodeUserId: undefined,
            status: Status.Active,
        };
        const mergedHost = {...existingHost, ...mergePayload};
        const savedHost = {...mergedHost, saved: true};

        mockHostRepo.findOne.mockResolvedValue(existingHost);
        mockHostRepo.merge.mockReturnValue(mergedHost);
        mockHostRepo.save.mockResolvedValue(savedHost);

        const result = await upsertHost(data);

        expect(mockHostRepo.findOne).toHaveBeenCalledWith({where: {name: 'example.com',status: Status.Active}});
        expect(mockHostRepo.merge).toHaveBeenCalledWith(existingHost, mergePayload);
        expect(mockHostRepo.save).toHaveBeenCalledWith(mergedHost);
        expect(result).toEqual(savedHost);
    });

    it('creates a new host if not found', async () => {
        const data = {hostName: 'newhost.com', region: 'US'};
        const createPayload = {
            name: 'newhost.com',
            type: 'ghes',
            region: 'US',
            apiUrl: undefined,
            version: undefined,
            veracodeOrganizationId: undefined,
            veracodeUserId: undefined,
            status: Status.Active,
        };
        const newHost = {id: 2, ...createPayload};

        mockHostRepo.findOne.mockResolvedValue(null);
        mockHostRepo.create.mockReturnValue(newHost);
        mockHostRepo.save.mockResolvedValue(newHost);

        const result = await upsertHost(data);

        expect(mockHostRepo.findOne).toHaveBeenCalledWith({where: {name: 'newhost.com', status: Status.Active}});
        expect(mockHostRepo.create).toHaveBeenCalledWith(createPayload);
        expect(mockHostRepo.save).toHaveBeenCalledWith(newHost);
        expect(result).toEqual(newHost);
    });

    it('handles transaction error properly', async () => {
        AppDataSource.transaction.mockRejectedValueOnce(new Error('DB failure'));

        await expect(upsertHost({hostName: 'fail.com'})).rejects.toThrow('DB failure');
    });
});

describe('insertProbotAppDetails', () => {
    let mockTransactionManager;
    let mockProbotAppRepo;

    beforeEach(() => {
        mockProbotAppRepo = {
            findOne: jest.fn(),
            merge: jest.fn(),
            create: jest.fn(),
            save: jest.fn(),
        };

        mockTransactionManager = {
            getRepository: jest.fn().mockReturnValue(mockProbotAppRepo),
        };

        jest.spyOn(AppDataSource, 'transaction').mockImplementation(async (cb) => cb(mockTransactionManager));
        jest.clearAllMocks();
    });

    it('updates existing probot app details if found', async () => {
        const data = {
            hostId: 'host-123',
            appId: 'app-123',
            privateKey: 'abc',
            webhookSecret: 'secret123'
        };
        const existingApp = {id: 1, hostId: 'host-123', privateKey: 'old'};
        const payload = {
            hostId: 'host-123',
            appId: 'app-123',
            privateKey: 'abc',
            webhookSecret: 'secret123',
            status: Status.Active
        };
        const mergedApp = {...existingApp, ...payload};
        const encryptedApp = {...mergedApp, privateKey: 'encrypted'};
        const savedApp = {id: 1, ...encryptedApp};

        mockProbotAppRepo.findOne.mockResolvedValue(existingApp);
        mockProbotAppRepo.merge.mockReturnValue(mergedApp);
        encryptSensitiveFields.mockReturnValue(encryptedApp);
        mockProbotAppRepo.save.mockResolvedValue(savedApp);

        const result = await insertProbotAppDetails(data);

        expect(mockProbotAppRepo.findOne).toHaveBeenCalledWith({where: {hostId: 'host-123', status: Status.Active}});
        expect(encryptSensitiveFields).toHaveBeenCalled();
        expect(mockProbotAppRepo.save).toHaveBeenCalled();
        expect(result).toEqual(savedApp);
    });

    it('creates new probot app details if not found', async () => {
        const data = {
            hostId: 'host-999',
            appId: 'app-999',
            privateKey: 'abc',
            webhookSecret: 'secret999'
        };
        const payload = {
            hostId: 'host-999',
            appId: 'app-999',
            privateKey: 'abc',
            webhookSecret: 'secret999',
            status: Status.Active
        };
        const newApp = payload;
        const encryptedApp = {...newApp, privateKey: 'encrypted'};
        const savedApp = {id: 2, ...encryptedApp};

        mockProbotAppRepo.findOne.mockResolvedValue(null);
        mockProbotAppRepo.create.mockReturnValue(newApp);
        encryptSensitiveFields.mockReturnValue(encryptedApp);
        mockProbotAppRepo.save.mockResolvedValue(savedApp);

        const result = await insertProbotAppDetails(data);

        expect(mockProbotAppRepo.findOne).toHaveBeenCalledWith({where: {hostId: 'host-999', status: Status.Active}});
        expect(encryptSensitiveFields).toHaveBeenCalled();
        expect(mockProbotAppRepo.save).toHaveBeenCalled();
        expect(result).toEqual(savedApp);
    });

    it('throws error if hostId is missing', async () => {
        await expect(insertProbotAppDetails({})).rejects.toThrow('hostId is required');
    });
});

describe('insertSecretData', () => {
    it('throws error if hostName is missing', async () => {
        await expect(insertSecretData({})).rejects.toThrow('Host name is required');
    });

    it('throws error if organizationId is missing', async () => {
        const data = {hostName: 'example.com'};
        await expect(insertSecretData(data)).rejects.toThrow('Organization ID is required');
    });

    it('throws error if organization not found', async () => {
        AppDataSource.transaction.mockImplementation(async (cb) => {
            const mockManager = {
                getRepository: jest.fn().mockReturnValue({
                    findOne: jest.fn().mockResolvedValue(null)
                })
            };
            return cb(mockManager);
        });

        const data = {hostName: 'example.com', organizationId: 'org-123'};
        await expect(insertSecretData(data)).rejects.toThrow('Organization not found');
    });

    it('throws error if transaction fails', async () => {
        AppDataSource.transaction.mockRejectedValueOnce(new Error('DB transaction failed'));

        await expect(insertSecretData({hostName: 'failhost.com', organizationId: 'org-123'})).rejects.toThrow('DB transaction failed');
    });
});

describe('fetchProbotAppDetailsByHostName', () => {
    let mockFindOne;
    let mockHostRepo;

    beforeEach(() => {
        mockFindOne = jest.fn();
        mockHostRepo = {findOne: mockFindOne};

        jest.spyOn(AppDataSource, 'getRepository').mockReturnValue(mockHostRepo);
        jest.clearAllMocks();
    });

    it('throws error if hostName is not provided', async () => {
        await expect(fetchProbotAppDetailsByHostName()).rejects.toThrow('Host name is required');
        expect(mockFindOne).not.toHaveBeenCalled();
    });

    it('returns probotapp details when found', async () => {
        const mockProbotApp = {
            id: 1,
            appId: 'app-123',
            privateKey: 'key',
            webhookSecret: 'secret',
            slug: 'test-slug',
            permissions: {issues: 'read'},
            events: ['push'],
            status: Status.Active
        };

        const mockHostData = {
            id: 42,
            name: 'testhost.com',
            apiUrl: 'https://api.github.com',
            type: 'ghes',
            region: 'US',
            probotapp: mockProbotApp,
        };

        mockFindOne.mockResolvedValue(mockHostData);

        const result = await fetchProbotAppDetailsByHostName('testhost.com');

        expect(AppDataSource.getRepository).toHaveBeenCalledWith(Host);
        expect(mockFindOne).toHaveBeenCalledWith({
            where: {name: 'testhost.com', status: Status.Active},
            relations: ['probotapp'],
            select: {
                id: true,
                name: true,
                apiUrl: true,
                type: true,
                region: true,
                probotapp: {
                    id: true,
                    appId: true,
                    name: true,
                    slug: true,
                    privateKey: true,
                    webhookSecret: true,
                    clientSecret: true,
                    permissions: true,
                    events: true,
                    status: true,
                },
            },
        });
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Retrieving probot app detail by testhost.com hostName from database'));
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Fetched test-slug app details'));
        expect(result).toEqual(mockHostData);
    });

    it('returns undefined if host is not found', async () => {
        mockFindOne.mockResolvedValue(null);

        const result = await fetchProbotAppDetailsByHostName('missinghost.com');

        expect(result).toBe(null);
        expect(mockFindOne).toHaveBeenCalled();
    });
});

describe('fetchSecretsByHostName', () => {
    it('throws an error if hostName is not provided', async () => {
        await expect(fetchSecretsByHostName()).rejects.toThrow('Host name is required');
    });

    it('throws an error if organizationId is not provided', async () => {
        await expect(fetchSecretsByHostName('example.com')).rejects.toThrow('organizationId is required');
    });

    it('returns null if organization not found', async () => {
        AppDataSource.getRepository = jest.fn().mockReturnValue({
            findOne: jest.fn().mockResolvedValue(null)
        });

        const result = await fetchSecretsByHostName('example.com', 'org-123');

        expect(result).toBeNull();
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('No secret record found'));
    });

    it('returns decrypted secret when found', async () => {
        const mockSecret = { id: 1, accessToken: 'encrypted' };
        const mockOrg = { id: 1, secret: mockSecret };

        AppDataSource.getRepository = jest.fn().mockReturnValue({
            findOne: jest.fn().mockResolvedValue(mockOrg)
        });

        decryptSensitiveFields.mockReturnValue({ id: 1, accessToken: 'decrypted' });

        const result = await fetchSecretsByHostName('example.com', 'org-123');

        expect(decryptSensitiveFields).toHaveBeenCalledWith(mockSecret);
        expect(result).toEqual({ id: 1, accessToken: 'decrypted' });
    });
});

describe('upsertOrganization', () => {
    let mockHostRepo;
    let mockOrgRepo;
    let mockFindOneHost;
    let mockFindOneOrg;
    let mockMerge;
    let mockCreate;
    let mockSave;

    beforeEach(() => {
        mockFindOneHost = jest.fn();
        mockFindOneOrg = jest.fn();
        mockMerge = jest.fn();
        mockCreate = jest.fn();
        mockSave = jest.fn();

        mockHostRepo = {findOne: mockFindOneHost};
        mockOrgRepo = {
            findOne: mockFindOneOrg,
            merge: mockMerge,
            create: mockCreate,
            save: mockSave,
        };

        jest.spyOn(AppDataSource, 'getRepository').mockImplementation((entity) => {
            if (entity === Host) return mockHostRepo;
            if (entity === Organization) return mockOrgRepo;
        });

        jest.clearAllMocks();
    });

    it('updates existing organization if it exists', async () => {
        const data = {hostName: 'example.com', name: 'Org1', organizationId: 'org-123'};
        const host = {id: 'host-1', name: 'example.com'};
        const existingOrg = {hostId: 'host-1', organizationId: 'org-123', name: 'OldOrg'};
        const mergedOrg = {hostId: 'host-1', organizationId: 'org-123', name: 'Org1'};

        mockFindOneHost.mockResolvedValue(host);
        mockFindOneOrg.mockResolvedValue(existingOrg);
        mockMerge.mockReturnValue(mergedOrg);
        mockSave.mockResolvedValue(mergedOrg);

        const result = await upsertOrganization(data);

        expect(mockFindOneHost).toHaveBeenCalledWith({where: {name: 'example.com', status: Status.Active}});
        expect(mockFindOneOrg).toHaveBeenCalledWith({where: {hostId: 'host-1', organizationId: 'org-123', status: Status.Active}});
        expect(mockMerge).toHaveBeenCalledWith(existingOrg, data);
        expect(mockSave).toHaveBeenCalledWith(mergedOrg);
        expect(result).toEqual(mergedOrg);
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Upserting Org1 organization data for host: example.com'));
    });

    it('creates new organization if it does not exist', async () => {
        const data = {hostName: 'example.com', name: 'Org2', organizationId: 'org-456'};
        const host = {id: 'host-2', name: 'example.com'};
        const createdOrg = {hostId: 'host-2', organizationId: 'org-456', name: 'Org2', installationId: expect.any(String)};
        const savedOrg = {id: 1, hostId: 'host-2', organizationId: 'org-456', name: 'Org2'};

        mockFindOneHost.mockResolvedValue(host);
        mockFindOneOrg.mockResolvedValue(null);
        mockCreate.mockReturnValue(createdOrg);
        mockSave.mockResolvedValue(savedOrg);

        const result = await upsertOrganization(data);

        expect(mockFindOneHost).toHaveBeenCalledWith({where: {name: 'example.com', status: Status.Active}});
        expect(mockFindOneOrg).toHaveBeenCalledWith({where: {hostId: 'host-2', organizationId: 'org-456', status: Status.Active}});
        expect(mockCreate).toHaveBeenCalled();
        expect(mockSave).toHaveBeenCalled();
        expect(result).toEqual(savedOrg);
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Upserting Org2 organization data for host: example.com'));
    });

    it('throws if host is not found', async () => {
        const data = {hostName: 'ghost.com', name: 'GhostOrg'};
        mockFindOneHost.mockResolvedValue(null);

        await expect(upsertOrganization(data)).rejects.toThrow();

        expect(mockFindOneHost).toHaveBeenCalledWith({where: {name: 'ghost.com', status: Status.Active}});
        expect(mockFindOneOrg).not.toHaveBeenCalled();
        expect(mockSave).not.toHaveBeenCalled();
    });
});

describe('fetchHostByVeracodeOrgId', () => {
    let mockFind;
    let mockHostRepo;

    beforeEach(() => {
        mockFind = jest.fn();
        mockHostRepo = {find: mockFind};

        jest.spyOn(AppDataSource, 'getRepository').mockImplementation((entity) => {
            if (entity === Host) return mockHostRepo;
        });

        jest.clearAllMocks();
    });

    it('should return a list of hosts with matching veracodeOrganizationId', async () => {
        const veracodeOrganizationId = 'org123';
        const veracodeUserId = 'user456';

        const mockHosts = [
            {
                id: 1,
                name: 'host1',
                organizations: [
                    {id: 10, name: 'orgA', appStatus: 'active'},
                ],
            },
            {
                id: 2,
                name: 'host2',
                organizations: [
                    {id: 11, name: 'orgB', appStatus: 'inactive'},
                ],
            },
        ];

        mockFind.mockResolvedValue(mockHosts);

        const result = await fetchGhesHostByVeracodeOrgId(veracodeOrganizationId, veracodeUserId);

        expect(AppDataSource.getRepository).toHaveBeenCalledWith(Host);
        expect(mockFind).toHaveBeenCalledWith({
            where: {veracodeOrganizationId, status: Status.Active},
            relations: ['organizations'],
            select: {
                id: true,
                name: true,
                organizations: {
                    id: true,
                    name: true,
                    appStatus: true,
                },
            },
        });
        expect(result).toEqual(mockHosts);
        expect(logger.info).toHaveBeenCalledWith(
            expect.stringContaining(`Retrieving host/s based on the ${veracodeOrganizationId} veracodeOrganizationId`)
        );
        expect(logger.info).toHaveBeenCalledWith(
            expect.stringContaining(`Fetched ${mockHosts.length} host(s)`)
        );
    });

    it('should return an empty array if no matching hosts are found', async () => {
        mockFind.mockResolvedValue([]);

        const result = await fetchGhesHostByVeracodeOrgId('unknownOrg', 'user999');

        expect(result).toEqual([]);
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Fetched 0 host(s)'));
    });
});

describe('fetchOrganizationDetails', () => {
    let mockFind;
    let mockHostRepo;

    beforeEach(() => {
        mockFind = jest.fn();
        mockHostRepo = {findOne: mockFind};

        jest.spyOn(AppDataSource, 'getRepository').mockImplementation((entity) => {
            if (entity === Host) return mockHostRepo;
        });

        jest.clearAllMocks();
    });

    it('should return a list of hosts with matching veracodeOrganizationId', async () => {
        const hostName = 'host1';
        const veracodeUserId = 'user456';

        const mockHosts = {
            id:1,
            name: 'host1',
            organizations: [
                {id: 10, name: 'orgA', appStatus: 'active', installationId: 'inst-1', status: Status.Active, created_date: new Date(), updated_date: new Date()},
                {id: 11, name: 'orgB', appStatus: 'inactive', installationId: 'inst-2', status: Status.Active, created_date: new Date(), updated_date: new Date()}
            ]
        };

        mockFind.mockResolvedValue(mockHosts);

        const result = await fetchOrganizationDetails(hostName);
        expect(AppDataSource.getRepository).toHaveBeenCalledWith(Host);
        expect(mockFind).toHaveBeenCalledWith({
            where: {name:hostName, status: Status.Active},
            relations: ['organizations'],
            select: {
                id: true,
                name: true,
                organizations: {
                    id: true,
                    name: true,
                    appStatus: true,
                    organizationId: true,
                    installationId: true,
                    path: true,
                    reason: true,
                    status: true,
                    created_date: true,
                    updated_date: true,
                },
            },
        });
        expect(result).toEqual(mockHosts.organizations);
        expect(logger.info).toHaveBeenCalledWith(
            expect.stringContaining(`Fetched ${mockHosts?.organizations?.length || 0} organization/s from database for hostName: ${hostName}`)
        );
    });

    it('should return an empty array if no matching hosts are found', async () => {
        mockFind.mockResolvedValue({});

        const result = await fetchOrganizationDetails("dummy");

        expect(result).toEqual([]);
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining("Retrieving organization/s based on the dummy hostName from database"));
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining("Fetched 0 organization/s from database for hostName: dummy"));
    });
});

describe('fetchOrganizationDetailsById', () => {
    let mockHostRepo;
    let mockOrganizationRepo;

    beforeEach(() => {
        // Reset mocks before each test
        mockHostRepo = {
            findOne: jest.fn(),
        };

        mockOrganizationRepo = {
            find: jest.fn(),
        };

        // Mock the repository getters
        jest.spyOn(AppDataSource, 'getRepository').mockImplementation((entity) => {
            if (entity === Host) return mockHostRepo;
            if (entity === Organization) return mockOrganizationRepo;
            return null;
        });

        jest.clearAllMocks();
    });

    it('should return empty array when host is not found', async () => {
        // Arrange
        const hostName = 'example.com';
        const organizationIds = ['org1', 'org2'];
        const veracodeOrganizationId = 'veracode123';
        const veracodeUserId = 'user123';

        mockHostRepo.findOne.mockResolvedValue(null);

        // Act
        const result = await fetchOrganizationDetailsById(hostName, organizationIds, veracodeOrganizationId, veracodeUserId);

        // Assert
        expect(result).toEqual([]);
        expect(mockHostRepo.findOne).toHaveBeenCalledWith({
            where: {
                name: hostName,
                status: Status.Active
            }
        });
        expect(logger.warn).toHaveBeenCalledWith(`No host found for ${hostName}`);
        expect(mockOrganizationRepo.find).not.toHaveBeenCalled();
    });

    it('should return organizations when found', async () => {
        // Arrange
        const hostName = 'example.com';
        const organizationIds = ['org1', 'org2'];
        const veracodeOrganizationId = 'veracode123';
        const veracodeUserId = 'user123';

        const mockHost = { id: 1, name: hostName };
        const mockOrganizations = [
            { id: 1, name: 'Org 1', organizationId: 'org1', appStatus: 'Active', appInstallationId: 'app-1', path: 'path1', reason: 'test' },
            { id: 2, name: 'Org 2', organizationId: 'org2', appStatus: 'Inactive', appInstallationId: 'app-2', path: 'path2', reason: 'test' }
        ];

        mockHostRepo.findOne.mockResolvedValue(mockHost);
        mockOrganizationRepo.find.mockResolvedValue(mockOrganizations);

        // Act
        const result = await fetchOrganizationDetailsById(hostName, organizationIds, veracodeOrganizationId, veracodeUserId);

        // Assert
        expect(result).toEqual(mockOrganizations);
        expect(mockHostRepo.findOne).toHaveBeenCalledWith({
            where: {
                name: hostName,
                status: Status.Active
            }
        });
        expect(mockOrganizationRepo.find).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    organizationId: In(organizationIds)
                })
            })
        );
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining(`Fetched ${mockOrganizations.length}`));
    });

    it('should return empty array when no organizations found', async () => {
        // Arrange
        const hostName = 'example.com';
        const organizationIds = ['org1', 'org2'];
        const veracodeOrganizationId = 'veracode123';
        const veracodeUserId = 'user123';

        const mockHost = { id: 1, name: hostName };

        mockHostRepo.findOne.mockResolvedValue(mockHost);
        mockOrganizationRepo.find.mockResolvedValue([]);

        // Act
        const result = await fetchOrganizationDetailsById(hostName, organizationIds, veracodeOrganizationId, veracodeUserId);

        // Assert
        expect(result).toEqual([]);
        expect(mockOrganizationRepo.find).toHaveBeenCalled();
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Fetched 0'));
    });

    it('should handle database errors gracefully', async () => {
        // Arrange
        const hostName = 'example.com';
        const organizationIds = ['org1', 'org2'];
        const veracodeOrganizationId = 'veracode123';
        const veracodeUserId = 'user123';

        const error = new Error('Database connection failed');
        mockHostRepo.findOne.mockRejectedValue(error);

        // Act & Assert
        await expect(fetchOrganizationDetailsById(hostName, organizationIds, veracodeOrganizationId, veracodeUserId))
            .rejects.toThrow('Database connection failed');
        expect(mockOrganizationRepo.find).not.toHaveBeenCalled();
    });

    it('should pass organizationIds to In operator correctly', async () => {
        // Arrange
        const hostName = 'example.com';
        const organizationIds = ['org1'];
        const veracodeOrganizationId = 'veracode123';
        const veracodeUserId = 'user123';

        const mockHost = { id: 1, name: hostName };
        mockHostRepo.findOne.mockResolvedValue(mockHost);
        mockOrganizationRepo.find.mockResolvedValue([]);

        // Act
        await fetchOrganizationDetailsById(hostName, organizationIds, veracodeOrganizationId, veracodeUserId);

        // Assert - verify the call was made with expected parameters
        expect(mockOrganizationRepo.find).toHaveBeenCalled();
        const callArgs = mockOrganizationRepo.find.mock.calls[0][0];
        expect(callArgs.where.organizationId).toBeDefined();
        expect(callArgs.where.status).toEqual(Status.Active);
    });
});

describe('removeSecretsByUpdatedDate', () => {
    let mockFind, mockDelete, mockRepository;

    beforeEach(() => {
        mockFind = jest.fn();
        mockDelete = jest.fn();
        mockRepository = {
            find: mockFind,
            delete: mockDelete,
        };

        AppDataSource.getRepository.mockReturnValue(mockRepository);
        logger.info.mockClear();
        logger.error.mockClear();
    });

    it('should delete secrets and log host names', async () => {
        const removalTime = new Date('2023-12-31');

        mockFind.mockResolvedValue([
            { id: 'secret1', updated_date: new Date('2023-01-01'), organization: { id: 'org1', name: 'Org1', organizationId: 'orgId1', installationId: 'inst1', host: { id: 'h1', name: 'host1' } } },
            { id: 'secret2', updated_date: new Date('2023-01-02'), organization: { id: 'org2', name: 'Org2', organizationId: 'orgId2', installationId: 'inst2', host: { id: 'h2', name: 'host2' } } },
        ]);

        mockDelete.mockResolvedValue({ affected: 2 });

        const result = await removeSecretsByUpdatedDate(removalTime);

        expect(mockFind).toHaveBeenCalledWith({
            where: {
                updated_date: LessThan(removalTime),
            },
            relations: {
                organization: {
                    host: true,
                },
            },
            select: {
                id: true,
                updated_date: true,
                status: true,
                organization: {
                    id: true,
                    name: true,
                    organizationId: true,
                    installationId: true,
                    host: {
                        id: true,
                        name: true,
                    },
                },
            },
        });

        expect(mockDelete).toHaveBeenCalledWith({
            id: In(['secret1', 'secret2']),
        });

        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Checking for secrets to delete'));
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Secret(s) deleted successfully'));

        expect(result).toEqual({ success: true, deletedCount: 2, message: 'Secret(s) deleted successfully' });
    });

    it('should return message when no secrets are found or deleted', async () => {
        const removalTime = new Date('2023-12-31');

        mockFind.mockResolvedValue([]);

        const result = await removeSecretsByUpdatedDate(removalTime);

        expect(mockFind).toHaveBeenCalled();
        expect(mockDelete).not.toHaveBeenCalled();
        expect(logger.info).toHaveBeenCalledWith('No secrets are eligible for deletion');
        expect(result).toEqual({
            success: false,
            deletedCount: 0,
            message: 'No secrets are eligible for deletion',
        });
    });

    it('should handle secrets with missing host names', async () => {
        const removalTime = new Date('2023-12-31');

        mockFind.mockResolvedValue([
            { id: 'secret1', updated_date: new Date('2023-01-01'), organization: { id: 'org1', name: 'UnknownOrg', organizationId: 'orgId1', installationId: 'inst1', host: null } },
            { id: 'secret2', updated_date: new Date('2023-01-02'), organization: { id: 'org2', name: 'Org2', organizationId: 'orgId2', installationId: 'inst2', host: { id: 'h2', name: undefined } } },
        ]);

        mockDelete.mockResolvedValue({ affected: 2 });

        const result = await removeSecretsByUpdatedDate(removalTime);

        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Secret(s) deleted successfully'));
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Unknown Host'));
        expect(result).toEqual({ success: true, deletedCount: 2, message: 'Secret(s) deleted successfully' });
    });

    it('should propagate errors from repository methods', async () => {
        const removalTime = new Date('2023-12-31');

        mockFind.mockRejectedValue(new Error('DB Failure'));

        await expect(removeSecretsByUpdatedDate(removalTime)).rejects.toThrow('DB Failure');
    });
});