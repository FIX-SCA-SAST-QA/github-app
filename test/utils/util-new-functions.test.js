const {
    buildOrgInstallationResponse,
    triggerManualPushEvent,
    validateManualScanInput,
    buildManualPushPayload,
    buildManualPushHeaders,
    removeNullAndUndefined,
} = require('../../src/utils/util');

const logger = require('../../src/utils/logging');

jest.mock('../../src/utils/logging', () => ({
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
}));

describe('buildOrgInstallationResponse', () => {
    it('should build installation response with correct structure', () => {
        const org = {
            organizationId: 'org-123',
            name: 'Test Organization',
            appStatus: 'Installed',
            appInstallationId: 'inst-456',
            reason: 'Setup complete'
        };
        const hostName = 'github.com';
        const appSlug = 'test-app';

        const result = buildOrgInstallationResponse(org, hostName, appSlug);

        expect(result).toHaveProperty('organizationId', 'org-123');
        expect(result).toHaveProperty('name', 'Test Organization');
        expect(result).toHaveProperty('status', 'Installed');
        expect(result).toHaveProperty('hostName', 'github.com');
        expect(result).toHaveProperty('appInstallationId', 'inst-456');
        expect(result).toHaveProperty('installationUrl');
        expect(result).toHaveProperty('reason', 'Setup complete');
    });

    it('should generate correct installation URL for cloud GitHub', () => {
        const org = {
            organizationId: 'org-123',
            name: 'Test Org'
        };
        const hostName = 'github.com';
        const appSlug = 'test-app';

        const result = buildOrgInstallationResponse(org, hostName, appSlug);

        expect(result.installationUrl).toContain('github.com/apps');
        expect(result.installationUrl).toContain('test-app');
        expect(result.installationUrl).toContain('org-123');
    });

    it('should generate correct installation URL for GHES', () => {
        const org = {
            organizationId: 'org-456',
            name: 'GHES Org'
        };
        const hostName = 'github.enterprise.com';
        const appSlug = 'ghes-app';

        const result = buildOrgInstallationResponse(org, hostName, appSlug);

        expect(result.installationUrl).toContain('github.enterprise.com/github-apps');
        expect(result.installationUrl).toContain('ghes-app');
    });
});

describe('validateManualScanInput', () => {
    it('should return null when all required fields are present', () => {
        const input = {
            hostName: 'github.com',
            organizationId: 'org-123',
            installationId: 'inst-456',
            repositoryName: 'test-repo',
            repoFullPath: 'owner/test-repo'
        };

        const result = validateManualScanInput(input);

        expect(result).toBeNull();
    });

    it('should return error message when hostName is missing', () => {
        const input = {
            organizationId: 'org-123',
            installationId: 'inst-456',
            repositoryName: 'test-repo'
        };

        const result = validateManualScanInput(input);

        expect(result).toContain('hostName');
        expect(result).toContain('Missing required field');
    });

    it('should return error message when organizationId is missing', () => {
        const input = {
            hostName: 'github.com',
            installationId: 'inst-456',
            repositoryName: 'test-repo'
        };

        const result = validateManualScanInput(input);

        expect(result).toContain('organizationId');
    });

    it('should return error message when installationId is missing', () => {
        const input = {
            hostName: 'github.com',
            organizationId: 'org-123',
            repositoryName: 'test-repo'
        };

        const result = validateManualScanInput(input);

        expect(result).toContain('installationId');
    });

    it('should return error when neither repositoryName nor repoFullPath provided', () => {
        const input = {
            hostName: 'github.com',
            organizationId: 'org-123',
            installationId: 'inst-456'
        };

        const result = validateManualScanInput(input);

        expect(result).toContain('repositoryName or repoFullPath');
    });

    it('should accept repoFullPath as alternative to repositoryName', () => {
        const input = {
            hostName: 'github.com',
            organizationId: 'org-123',
            installationId: 'inst-456',
            repoFullPath: 'owner/test-repo'
        };

        const result = validateManualScanInput(input);

        expect(result).toBeNull();
    });
});

describe('buildManualPushPayload', () => {
    it('should build push payload with correct structure', () => {
        const input = {
            repository: {
                id: 'repo-123',
                name: 'test-repo',
                full_name: 'owner/test-repo',
                private: false,
                language: 'JavaScript',
                archived: false,
                default_branch: 'main',
                html_url: 'https://github.com/owner/test-repo',
                clone_url: 'https://github.com/owner/test-repo.git',
                owner: { type: 'Organization' }
            },
            organization: {
                name: 'test-org',
                organizationId: 'org-123'
            },
            appInstallationId: '456',
            analysisBranch: 'main',
            commitSha: 'abc123def456'
        };

        const result = buildManualPushPayload(input);

        expect(result).toHaveProperty('ref', 'refs/heads/main');
        expect(result).toHaveProperty('repository');
        expect(result).toHaveProperty('installation');
        expect(result).toHaveProperty('head_commit');
        expect(result).toHaveProperty('before', '0000000000000000000000000000000000000000');
        expect(result).toHaveProperty('after', 'abc123def456');
    });

    it('should include correct branch reference', () => {
        const input = {
            repository: { id: 'repo-123', name: 'test', full_name: 'a/b', private: false, language: '', archived: false, default_branch: 'main', html_url: '', clone_url: '' },
            organization: { name: 'org', organizationId: 'org-123' },
            appInstallationId: '456',
            analysisBranch: 'develop',
            commitSha: 'abc123'
        };

        const result = buildManualPushPayload(input);

        expect(result.ref).toBe('refs/heads/develop');
    });

    it('should include commit SHA in head_commit', () => {
        const input = {
            repository: { id: 'repo-123', name: 'test', full_name: 'a/b', private: false, language: '', archived: false, default_branch: 'main', html_url: 'https://github.com/a/b', clone_url: '' },
            organization: { name: 'org', organizationId: 'org-123' },
            appInstallationId: '456',
            analysisBranch: 'main',
            commitSha: 'abc123def456'
        };

        const result = buildManualPushPayload(input);

        expect(result.head_commit).toBeDefined();
        expect(result.head_commit.id).toBe('abc123def456');
        expect(result.head_commit.message).toBe('Manual scan execution');
        expect(result.head_commit.author.name).toBe('manual-scan');
    });

    it('should include installation ID', () => {
        const input = {
            repository: { id: 'repo-123', name: 'test', full_name: 'a/b', private: false, language: '', archived: false, default_branch: 'main', html_url: '', clone_url: '' },
            organization: { name: 'org', organizationId: 'org-123' },
            appInstallationId: '789',
            analysisBranch: 'main',
            commitSha: 'abc'
        };

        const result = buildManualPushPayload(input);

        expect(result.installation.id).toBe(789);
    });
});

describe('buildManualPushHeaders', () => {
    it('should build headers with GitHub event type', () => {
        const input = { hostName: 'github.com' };

        const result = buildManualPushHeaders(input);

        expect(result).toHaveProperty('x-github-event', 'push');
    });

    it('should include required GitHub headers', () => {
        const input = { hostName: 'github.com' };

        const result = buildManualPushHeaders(input);

        expect(result).toHaveProperty('x-github-event', 'push');
        expect(result).toHaveProperty('x-github-delivery');
        expect(result).toHaveProperty('x-github-enterprise-host');
    });

    it('should include host information', () => {
        const input = { hostName: 'github.enterprise.com' };

        const result = buildManualPushHeaders(input);

        expect(result).toBeDefined();
        expect(result['x-github-enterprise-host']).toBe('github.enterprise.com');
    });

    it('should merge with original headers', () => {
        const input = {
            originalHeaders: { 'X-Custom-Header': 'custom-value' },
            hostName: 'github.com'
        };

        const result = buildManualPushHeaders(input);

        expect(result['X-Custom-Header']).toBe('custom-value');
        expect(result['x-github-event']).toBe('push');
    });
});

describe('removeNullAndUndefined', () => {
    it('should remove null values from object', () => {
        const obj = {
            a: 'value',
            b: null,
            c: 'another'
        };

        const result = removeNullAndUndefined(obj);

        expect(result).toEqual({
            a: 'value',
            c: 'another'
        });
        expect(result.b).toBeUndefined();
    });

    it('should remove undefined values from object', () => {
        const obj = {
            a: 'value',
            b: undefined,
            c: 'another'
        };

        const result = removeNullAndUndefined(obj);

        expect(result).toEqual({
            a: 'value',
            c: 'another'
        });
        expect(result.b).toBeUndefined();
    });

    it('should preserve falsy values that are not null or undefined', () => {
        const obj = {
            a: 0,
            b: false,
            c: '',
            d: null,
            e: undefined
        };

        const result = removeNullAndUndefined(obj);

        expect(result.a).toBe(0);
        expect(result.b).toBe(false);
        expect(result.c).toBe('');
        expect(result.d).toBeUndefined();
        expect(result.e).toBeUndefined();
    });

    it('should only filter top-level keys, not nested values', () => {
        const obj = {
            a: { b: 'value', c: null },
            d: 'test'
        };

        const result = removeNullAndUndefined(obj);

        expect(result.a).toBeDefined();
        expect(result.a.b).toBe('value');
        expect(result.a.c).toBe(null);
        expect(result.d).toBe('test');
    });

    it('should handle empty object', () => {
        const obj = {};

        const result = removeNullAndUndefined(obj);

        expect(result).toEqual({});
    });

    it('should handle object with all null/undefined values', () => {
        const obj = {
            a: null,
            b: undefined,
            c: null
        };

        const result = removeNullAndUndefined(obj);

        expect(Object.keys(result).length).toBe(0);
    });
});
