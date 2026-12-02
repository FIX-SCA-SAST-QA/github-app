const crypto = require('crypto');

const mockFind = jest.fn();

jest.mock('../../src/utils/logging', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
jest.mock('../../src/db', () => ({
    AppDataSource: { getRepository: jest.fn(() => ({ find: mockFind })) }
}));

const { findCorrelationIdByHash } = require('../../src/services/fixRequestRepository');

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

describe('findCorrelationIdByHash', () => {
    const first = '11111111-1111-4111-8111-111111111111';
    const second = '22222222-2222-4222-8222-222222222222';

    beforeEach(() => {
        mockFind.mockReset();
        mockFind.mockResolvedValue([{ correlation_id: first }, { correlation_id: second }]);
    });

    it('returns only the request whose correlation_id matches the hash', async () => {
        await expect(findCorrelationIdByHash('owner/repo', 7, sha256(second))).resolves.toBe(second);
        expect(mockFind).toHaveBeenCalledWith({
            select: ['correlation_id'],
            where: { repository: 'owner/repo', issue_number: '7', processed: false }
        });
    });

    it('returns null when no request on the PR matches', async () => {
        await expect(findCorrelationIdByHash('owner/repo', 7, sha256('other'))).resolves.toBeNull();
    });

    it('returns null without querying when no hash was uploaded', async () => {
        await expect(findCorrelationIdByHash('owner/repo', 7, undefined)).resolves.toBeNull();
        expect(mockFind).not.toHaveBeenCalled();
    });

    it('does not accept the raw correlation_id in place of its hash', async () => {
        await expect(findCorrelationIdByHash('owner/repo', 7, first)).resolves.toBeNull();
    });
});
