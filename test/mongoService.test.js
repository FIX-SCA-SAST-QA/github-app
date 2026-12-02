// Set up required MongoDB environment variables before any imports
process.env.MONGO_DB_URL = 'mongodb://localhost:27017';
process.env.MONGO_DB_NAME = 'test-db';

const { MongoClient } = require('mongodb');
const { getOrgIdByScmAppId } = require('../src/services/mongoService');

jest.mock('mongodb', () => {
    const originalModule = jest.requireActual('mongodb');
    return {
        ...originalModule,
        MongoClient: {
            connect: jest.fn(),
        },
    };
});

describe('MongoDB Client Mocking', () => {
    const veracodeOrgUUId = 'a925d3e4-a701';
    beforeEach(() => {
        MongoClient.connect.mockResolvedValue({
            db: () => ({
                collection: () => ({
                    findOne: jest.fn().mockResolvedValue({ scmAppInstallId: '58769161', veracodeOrgUUId: veracodeOrgUUId}),
                }),
            }),
        });
    });

    it('should get a veracode org uuid using mocked MongoDB client', async () => {
        const orgId = await getOrgIdByScmAppId('58769161');
        expect(orgId).toBe(veracodeOrgUUId);
    });
});