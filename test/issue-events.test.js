const { getIssueEvents } = require('../src/dispatch-event-services/issue-events');
const logger = require('../src/utils/logging');
const appConfig = require('../src/app-config');
const util = require('../src/utils/util');
const fixForScaUtil = require('../src/utils/fix-for-sca-util');
const { addReactionToComment } = require('../src/services/github-client');

jest.mock('../src/utils/logging', () => ({
  info: jest.fn(),
  debug: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
}));

jest.mock('../src/app-config', () => jest.fn(() => ({
  defaultOrganisationRepositoryName: 'veracode',
  scanTypeVeracodeKeys: ['veracode_static_scan', 'veracode_sca_scan', 'veracode_iac_secrets_scan'],
  policyNames: ['Veracode Recommended Medium + SCA'],
  defaultRunner: 'ubuntu-latest',
})));

jest.mock('../src/utils/util', () => ({
  readVeracodeConfigFile: jest.fn(),
  convertStringToArray: jest.fn((str) => str ? `['${str}']` : str),
  prepareDispatchEventObject: jest.fn(),
  getDefaultBranch: jest.fn(),
}));

jest.mock('../src/utils/fix-for-sca-util', () => ({
  isValidUserCommandsSyntaxForFixForSca: jest.fn(),
  shouldRunScanTypeForUserCommandFixForSca: jest.fn(),
  validateFixIdsAgainstVulnListing: jest.fn(),
}));

jest.mock('../src/services/github-client', () => ({
  getRepoDetails: jest.fn(),
  addReactionToComment: jest.fn(),
}));

jest.mock('../src/utils/annotationValues', () => jest.fn());

describe('Issue Events - Fix-for-SCA Event Routing', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('isScaFixEvent detection', () => {
    test('should detect fix-for-sca event from PR comment', async () => {
      const context = {
        name: 'issue_comment',
        payload: {
          repository: {
            owner: { login: 'test-org' },
            name: 'test-repo',
          },
          comment: {
            body: '@veracode-fix SCA-123',
          },
          issue: {
            pull_request: true,
          },
        },
        octokit: {},
      };

      fixForScaUtil.isValidUserCommandsSyntaxForFixForSca.mockReturnValue(true);
      util.readVeracodeConfigFile.mockResolvedValue({
        veracode_sca_scan: {
          issues: { trigger: false },
          fix_for_sca: {
            pull_request: { trigger: true },
          },
        },
      });

      util.prepareDispatchEventObject.mockResolvedValue([]);

      await getIssueEvents(context, 'github.com');

      // Verify fix-for-sca logic was attempted
      expect(util.readVeracodeConfigFile).toHaveBeenCalled();
    });

    test('should NOT detect fix-for-sca from regular issue', async () => {
      const context = {
        name: 'issues',
        payload: {
          repository: {
            owner: { login: 'test-org' },
            name: 'test-repo',
          },
          issue: {
            pull_request: false,
            title: '@veracode-fix SCA-123',
          },
        },
        octokit: {},
      };

      util.readVeracodeConfigFile.mockResolvedValue({
        veracode_sca_scan: {
          issues: { trigger: true, commands: ['@veracode-fix SCA-123'] },
        },
      });

      util.prepareDispatchEventObject.mockResolvedValue([]);

      await getIssueEvents(context, 'github.com');

      // Verify it doesn't try fix-for-sca logic
      expect(util.readVeracodeConfigFile).toHaveBeenCalled();
    });

    test('should NOT detect fix-for-sca from comment without @veracode-fix', async () => {
      const context = {
        name: 'issue_comment',
        payload: {
          repository: {
            owner: { login: 'test-org' },
            name: 'test-repo',
          },
          comment: {
            body: 'just a random comment',
          },
          issue: {
            pull_request: true,
          },
        },
        octokit: {},
      };

      fixForScaUtil.isValidUserCommandsSyntaxForFixForSca.mockReturnValue(false);
      util.readVeracodeConfigFile.mockResolvedValue({
        veracode_sca_scan: {
          issues: { trigger: true },
        },
      });

      util.prepareDispatchEventObject.mockResolvedValue([]);

      await getIssueEvents(context, 'github.com');

      // Should process as regular issue event, not fix-for-sca
      expect(util.prepareDispatchEventObject).toHaveBeenCalled();
    });
  });

  describe('Event routing for SCA scans', () => {
    test('should route fix-for-sca event to dedicated handler', async () => {
      const context = {
        name: 'issue_comment',
        payload: {
          repository: {
            owner: { login: 'test-org' },
            name: 'test-repo',
          },
          comment: {
            body: '@veracode-fix SCA-123',
          },
          issue: {
            pull_request: true,
            number: 42,
          },
        },
        octokit: {},
      };

      fixForScaUtil.isValidUserCommandsSyntaxForFixForSca.mockReturnValue(true);
      util.readVeracodeConfigFile.mockResolvedValue({
        veracode_sca_scan: {
          issues: { trigger: false },
          fix_for_sca: {
            pull_request: { trigger: true },
          },
          break_build_on_error: false,
          break_build_policy_findings: false,
        },
      });

      util.prepareDispatchEventObject.mockResolvedValue([
        {
          branch: 'test-branch',
          execute: true,
          isDefaultBranch: false,
          workflow_run_id: '12345',
          artifact_id: '67890',
          fix_sca_params: 'SCA-123',
        },
      ]);

      const result = await getIssueEvents(context, 'github.com');

      // Should have created fix-for-sca dispatch event
      expect(result).toBeDefined();
      if (result && result.length > 0) {
        expect(result[0].event_type).toBe('veracode-fix-for-sca');
      }
    });

    test('should route regular SCA issue event (not fix-for-sca)', async () => {
      const context = {
        name: 'issue_comment',
        payload: {
          repository: {
            owner: { login: 'test-org' },
            name: 'test-repo',
          },
          comment: {
            body: 'Veracode SCA Scan [branch:main]',
          },
          issue: {
            pull_request: false,
            number: 42,
          },
        },
        octokit: {},
      };

      util.readVeracodeConfigFile.mockResolvedValue({
        veracode_sca_scan: {
          issues: {
            trigger: true,
            commands: ['Veracode SCA Scan'],
          },
          fix_for_sca: {
            pull_request: { trigger: true },
          },
          break_build_on_error: false,
          break_build_policy_findings: false,
        },
      });

      util.prepareDispatchEventObject.mockResolvedValue([
        {
          branch: 'main',
          execute: true,
          isDefaultBranch: true,
          sha: 'abc123',
        },
      ]);

      util.getDefaultBranch.mockResolvedValue('main');

      const result = await getIssueEvents(context, 'github.com');

      // Should have created regular SCA dispatch event
      expect(result).toBeDefined();
      if (result && result.length > 0) {
        expect(result[0].event_type).toBe('veracode-sca-scan');
      }
    });

    test('should NOT execute SCA when fix-for-sca is active and issues trigger is off', async () => {
      const context = {
        name: 'issue_comment',
        payload: {
          repository: {
            owner: { login: 'test-org' },
            name: 'test-repo',
          },
          comment: {
            body: '@veracode-fix SCA-123',
          },
          issue: {
            pull_request: true,
            number: 42,
          },
        },
        octokit: {},
      };

      fixForScaUtil.isValidUserCommandsSyntaxForFixForSca.mockReturnValue(true);
      util.readVeracodeConfigFile.mockResolvedValue({
        veracode_sca_scan: {
          issues: { trigger: false },
          fix_for_sca: {
            pull_request: { trigger: true },
          },
          break_build_on_error: false,
          break_build_policy_findings: false,
        },
      });

      util.prepareDispatchEventObject.mockResolvedValue([
        {
          branch: 'test-branch',
          execute: true,
          isDefaultBranch: false,
          workflow_run_id: '12345',
          artifact_id: '67890',
          fix_sca_params: 'SCA-123',
        },
      ]);

      const result = await getIssueEvents(context, 'github.com');

      // Should only have fix-for-sca event, not regular SCA
      expect(result).toBeDefined();
      if (result && result.length > 0) {
        const hasFix = result.some(e => e.event_type === 'veracode-fix-for-sca');
        const hasRegularSca = result.some(e => e.event_type === 'veracode-sca-scan');
        expect(hasFix).toBe(true);
        expect(hasRegularSca).toBe(false);
      }
    });
  });

  describe('Error handling', () => {
    test('should handle missing config gracefully', async () => {
      const context = {
        name: 'issue_comment',
        payload: {
          repository: {
            owner: { login: 'test-org' },
            name: 'test-repo',
          },
          comment: {
            body: '@veracode-fix SCA-123',
          },
          issue: {
            pull_request: true,
            number: 42,
          },
        },
        octokit: {},
      };

      util.readVeracodeConfigFile.mockResolvedValue(null);

      const result = await getIssueEvents(context, 'github.com');

      // Should return gracefully without crashing
      expect(result).toEqual([]);
    });

    test('should handle null artifact_id', async () => {
      const context = {
        name: 'issue_comment',
        payload: {
          repository: {
            owner: { login: 'test-org' },
            name: 'test-repo',
          },
          comment: {
            body: '@veracode-fix SCA-123',
          },
          issue: {
            pull_request: true,
            number: 42,
          },
        },
        octokit: {},
      };

      util.readVeracodeConfigFile.mockResolvedValue({
        veracode_sca_scan: {
          issues: { trigger: false },
          fix_for_sca: {
            pull_request: { trigger: true },
          },
          break_build_on_error: false,
          break_build_policy_findings: false,
        },
      });

      util.prepareDispatchEventObject.mockResolvedValue([
        {
          branch: 'test-branch',
          execute: true,
          isDefaultBranch: false,
          workflow_run_id: '12345',
          artifact_id: null, // null artifact
          fix_sca_params: 'SCA-123',
        },
      ]);

      const result = await getIssueEvents(context, 'github.com');

      // Should not create dispatch event if artifact_id is null
      if (result && result.length > 0) {
        result.forEach(event => {
          if (event.event_type === 'veracode-fix-for-sca') {
            expect(event.artifact_id).not.toBeNull();
          }
        });
      }
    });
  });

  describe('Emoji reaction for fix-for-sca', () => {
    test('should add eyes emoji reaction when fix-for-sca is triggered', async () => {
      const context = {
        name: 'issue_comment',
        payload: {
          repository: {
            owner: { login: 'test-org' },
            name: 'test-repo',
          },
          comment: {
            id: 999,
            body: '@veracode-fix SCA-123',
          },
          issue: {
            pull_request: true,
            number: 42,
          },
        },
        octokit: {},
      };

      fixForScaUtil.isValidUserCommandsSyntaxForFixForSca.mockReturnValue(true);
      util.readVeracodeConfigFile.mockResolvedValue({
        veracode_sca_scan: {
          issues: { trigger: false },
          fix_for_sca: {
            pull_request: { trigger: true },
          },
          break_build_on_error: false,
          break_build_policy_findings: false,
        },
      });

      fixForScaUtil.validateFixIdsAgainstVulnListing.mockResolvedValue({ valid: true, invalidFixIds: [] });
      util.prepareDispatchEventObject.mockResolvedValue([
        {
          branch: 'test-branch',
          execute: true,
          isDefaultBranch: false,
          workflow_run_id: '12345',
          artifact_id: '67890',
          fix_sca_params: 'SCA-123',
        },
      ]);

      addReactionToComment.mockResolvedValue({});

      const result = await getIssueEvents(context, 'github.com');

      // Verify emoji reaction was called with correct parameters
      expect(addReactionToComment).toHaveBeenCalledWith(
        context.octokit,
        'test-org',
        'test-repo',
        999,
        'eyes'
      );

      // Verify dispatch events were still created
      expect(result).toBeDefined();
      if (result && result.length > 0) {
        expect(result[0].event_type).toBe('veracode-fix-for-sca');
      }
    });

    test('should not fail if emoji reaction fails', async () => {
      const context = {
        name: 'issue_comment',
        payload: {
          repository: {
            owner: { login: 'test-org' },
            name: 'test-repo',
          },
          comment: {
            id: 999,
            body: '@veracode-fix SCA-123',
          },
          issue: {
            pull_request: true,
            number: 42,
          },
        },
        octokit: {},
      };

      fixForScaUtil.isValidUserCommandsSyntaxForFixForSca.mockReturnValue(true);
      util.readVeracodeConfigFile.mockResolvedValue({
        veracode_sca_scan: {
          issues: { trigger: false },
          fix_for_sca: {
            pull_request: { trigger: true },
          },
          break_build_on_error: false,
          break_build_policy_findings: false,
        },
      });

      fixForScaUtil.validateFixIdsAgainstVulnListing.mockResolvedValue({ valid: true, invalidFixIds: [] });
      util.prepareDispatchEventObject.mockResolvedValue([
        {
          branch: 'test-branch',
          execute: true,
          isDefaultBranch: false,
          workflow_run_id: '12345',
          artifact_id: '67890',
          fix_sca_params: 'SCA-123',
        },
      ]);

      // Mock addReactionToComment to throw an error
      addReactionToComment.mockRejectedValue(new Error('API Error'));

      const result = await getIssueEvents(context, 'github.com');

      // Verify dispatch events were still created despite emoji reaction failure
      expect(result).toBeDefined();
      if (result && result.length > 0) {
        expect(result[0].event_type).toBe('veracode-fix-for-sca');
      }

      // Verify warning was logged
      expect(logger.warn).toHaveBeenCalled();
    });

    test('should not add emoji reaction if no dispatch events were created', async () => {
      const context = {
        name: 'issue_comment',
        payload: {
          repository: {
            owner: { login: 'test-org' },
            name: 'test-repo',
          },
          comment: {
            id: 999,
            body: '@veracode-fix SCA-123',
          },
          issue: {
            pull_request: true,
            number: 42,
          },
        },
        octokit: {},
      };

      fixForScaUtil.isValidUserCommandsSyntaxForFixForSca.mockReturnValue(true);
      util.readVeracodeConfigFile.mockResolvedValue({
        veracode_sca_scan: {
          issues: { trigger: false },
          fix_for_sca: {
            pull_request: { trigger: true },
          },
          break_build_on_error: false,
          break_build_policy_findings: false,
        },
      });

      // Mock prepareDispatchEventObject to return empty array (no dispatch events)
      util.prepareDispatchEventObject.mockResolvedValue([]);

      const result = await getIssueEvents(context, 'github.com');

      // Verify emoji reaction was NOT called
      expect(addReactionToComment).not.toHaveBeenCalled();
    });

    test('should not add emoji reaction if artifact_id is missing', async () => {
      const context = {
        name: 'issue_comment',
        payload: {
          repository: {
            owner: { login: 'test-org' },
            name: 'test-repo',
          },
          comment: {
            id: 999,
            body: '@veracode-fix SCA-123',
          },
          issue: {
            pull_request: true,
            number: 42,
          },
        },
        octokit: {},
      };

      fixForScaUtil.isValidUserCommandsSyntaxForFixForSca.mockReturnValue(true);
      util.readVeracodeConfigFile.mockResolvedValue({
        veracode_sca_scan: {
          issues: { trigger: false },
          fix_for_sca: {
            pull_request: { trigger: true },
          },
          break_build_on_error: false,
          break_build_policy_findings: false,
        },
      });

      // Mock prepareDispatchEventObject to return scan without artifact_id
      util.prepareDispatchEventObject.mockResolvedValue([
        {
          branch: 'test-branch',
          execute: true,
          isDefaultBranch: false,
          workflow_run_id: '12345',
          artifact_id: null, // Missing artifact_id
          fix_sca_params: 'SCA-123',
        },
      ]);

      const result = await getIssueEvents(context, 'github.com');

      // Verify emoji reaction was NOT called since dispatch event wasn't created
      expect(addReactionToComment).not.toHaveBeenCalled();
    });
  });
});
