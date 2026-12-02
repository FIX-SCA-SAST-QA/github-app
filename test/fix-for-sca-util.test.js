const fixForScaUtil = require('../src/utils/fix-for-sca-util');
const {
  parseUserComment,
  isValidUserCommandsSyntaxForFixForSca,
  shouldProcessFixForSCAComment,
  parseOutWorkflowRunIdFromComment,
  validateFixIdsAgainstVulnListing,
  createInvalidFixIdsMessage,
} = fixForScaUtil;
const logger = require('../src/utils/logging');
const { listWorkflowRunArtifacts, downloadArtifact, postComment } = require('../src/services/github-client');
const { artifact_folder } = require('../src/constant');
const AdmZip = require('adm-zip');
const fsExtra = require('fs-extra');

// Import handleFixForScaComment for integration tests
const issueEvents = require('../src/dispatch-event-services/issue-events');

jest.mock('../src/utils/logging', () => ({
  info: jest.fn(),
  debug: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
}));
jest.mock('../src/services/github-client');
jest.mock('adm-zip');
jest.mock('fs-extra');

describe('Fix-for-SCA User Comment Parsing', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('parseUserComment()', () => {
    test('should parse single SCA issue ID', () => {
      const userCommand = '@veracode-fix SCA-4128-2141';
      const result = parseUserComment(userCommand);
      expect(result).toBe('SCA-4128-2141');
    });

    test('should parse multiple comma-separated SCA issue IDs', () => {
      const userCommand = '@veracode-fix SCA-123, SCA-456, SCA-789';
      const result = parseUserComment(userCommand);
      expect(result).toBe('SCA-123,SCA-456,SCA-789');
    });

    test('should handle SCA-* (fix all) pattern', () => {
      const userCommand = '@veracode-fix SCA-*';
      const result = parseUserComment(userCommand);
      expect(result).toBe('SCA-*');
    });

    test('should return SCA-* when mixed with other IDs', () => {
      const userCommand = '@veracode-fix SCA-123, SCA-*, SCA-456';
      const result = parseUserComment(userCommand);
      expect(result).toBe('SCA-*');
    });

    test('should handle IDs with extra whitespace', () => {
      const userCommand = '@veracode-fix   SCA-123  ,  SCA-456  ';
      const result = parseUserComment(userCommand);
      expect(result).toBe('SCA-123,SCA-456');
    });

    test('should stop parsing at first non-SCA item', () => {
      const userCommand = '@veracode-fix SCA-123, SCA-456, some-other-text';
      const result = parseUserComment(userCommand);
      expect(result).toBe('SCA-123,SCA-456');
    });

    test('should handle text after SCA ID on same line', () => {
      const userCommand = '@veracode-fix SCA-123 this is extra text';
      const result = parseUserComment(userCommand);
      expect(result).toBe('SCA-123');
    });

    test('should return empty array if no @veracode-fix pattern', () => {
      const userCommand = 'just some random comment';
      const result = parseUserComment(userCommand);
      expect(result).toEqual([]);
    });

    test('should return empty string if @veracode-fix has no SCA IDs', () => {
      const userCommand = '@veracode-fix please fix this';
      const result = parseUserComment(userCommand);
      expect(result).toBe('');
    });

    test('should handle @veracode-fix at different positions', () => {
      const userCommand = 'Hey @veracode-fix SCA-999 please';
      const result = parseUserComment(userCommand);
      expect(result).toBe('SCA-999');
    });
  });

  describe('isValidUserCommandsSyntaxForFixForSca()', () => {
    test('should validate command with single SCA ID', () => {
      const userCommand = '@veracode-fix SCA-123';
      const result = isValidUserCommandsSyntaxForFixForSca(userCommand);
      expect(result).toBe(true);
    });

    test('should validate command with multiple SCA IDs', () => {
      const userCommand = '@veracode-fix SCA-123, SCA-456, SCA-789';
      const result = isValidUserCommandsSyntaxForFixForSca(userCommand);
      expect(result).toBe(true);
    });

    test('should validate SCA-* pattern', () => {
      const userCommand = '@veracode-fix SCA-*';
      const result = isValidUserCommandsSyntaxForFixForSca(userCommand);
      expect(result).toBe(true);
    });

    test('should reject command without @veracode-fix', () => {
      const userCommand = 'SCA-123';
      const result = isValidUserCommandsSyntaxForFixForSca(userCommand);
      expect(result).toBe(false);
    });

    test('should reject command with @veracode-fix but no SCA IDs', () => {
      const userCommand = '@veracode-fix please fix this';
      const result = isValidUserCommandsSyntaxForFixForSca(userCommand);
      expect(result).toBe(false);
    });

    test('should reject command starting with non-SCA item', () => {
      const userCommand = '@veracode-fix STATIC-123';
      const result = isValidUserCommandsSyntaxForFixForSca(userCommand);
      expect(result).toBe(false);
    });

    test('should log warning when validation fails', () => {
      const userCommand = '@veracode-fix no-sca-here';
      isValidUserCommandsSyntaxForFixForSca(userCommand);
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe('shouldProcessFixForSCAComment()', () => {
    test('should return true when all conditions met', async () => {
      const veracodeScanConfig = {
        fix_for_sca: {
          pull_request: {
            trigger: true,
          },
        },
      };
      const context = {
        payload: {
          issue: {
            pull_request: true,
          },
        },
      };
      const scanType = 'veracode_sca_scan';

      const result = await shouldProcessFixForSCAComment(veracodeScanConfig, context, scanType);
      expect(result).toBe(true);
    });

    test('should return false when scanType is not veracode_sca_scan', async () => {
      const veracodeScanConfig = {
        fix_for_sca: {
          pull_request: {
            trigger: true,
          },
        },
      };
      const context = {
        payload: {
          issue: {
            pull_request: true,
          },
        },
      };
      const scanType = 'veracode_static_scan';

      const result = await shouldProcessFixForSCAComment(veracodeScanConfig, context, scanType);
      expect(result).toBe(false);
    });

    test('should return false when fix_for_sca is not enabled', async () => {
      const veracodeScanConfig = {
        fix_for_sca: {
          pull_request: {
            trigger: false,
          },
        },
      };
      const context = {
        payload: {
          issue: {
            pull_request: true,
          },
        },
      };
      const scanType = 'veracode_sca_scan';

      const result = await shouldProcessFixForSCAComment(veracodeScanConfig, context, scanType);
      expect(result).toBe(false);
    });

    test('should return false when not a PR comment', async () => {
      const veracodeScanConfig = {
        fix_for_sca: {
          pull_request: {
            trigger: true,
          },
        },
      };
      const context = {
        payload: {
          issue: {
            pull_request: false,
          },
        },
      };
      const scanType = 'veracode_sca_scan';

      const result = await shouldProcessFixForSCAComment(veracodeScanConfig, context, scanType);
      expect(result).toBe(false);
    });

    test('should return false when fix_for_sca config missing', async () => {
      const veracodeScanConfig = {};
      const context = {
        payload: {
          issue: {
            pull_request: true,
          },
        },
      };
      const scanType = 'veracode_sca_scan';

      const result = await shouldProcessFixForSCAComment(veracodeScanConfig, context, scanType);
      expect(result).toBe(false);
    });
  });
});

describe("parseOutWorkflowRunIdFromComment", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe("Valid workflow run ID extraction", () => {
        it("should extract workflow run ID from valid comment body", async () => {
            const comment = {
                body: "Workflow run: https://github.com/org/repo/actions/runs/12345678"
            };
            
            const result = await parseOutWorkflowRunIdFromComment(comment);
            expect(result).toBe("12345678");
            expect(logger.info).toHaveBeenCalled();
        });

        it("should extract workflow run ID with extra whitespace", async () => {
            const comment = {
                body: "Workflow run:   https://github.com/org/repo/actions/runs/987654321"
            };
            
            const result = await parseOutWorkflowRunIdFromComment(comment);
            expect(result).toBe("987654321");
        });

        it("should extract workflow run ID from different GitHub Enterprise hosts", async () => {
            const comment = {
                body: "Workflow run: https://github.enterprise.com/org/repo/actions/runs/555555"
            };
            
            const result = await parseOutWorkflowRunIdFromComment(comment, "github.enterprise.com");
            expect(result).toBe("555555");
        });

        it("should extract large workflow run ID", async () => {
            const comment = {
                body: "Workflow run: https://github.com/veracode/app/actions/runs/9999999999"
            };
            
            const result = await parseOutWorkflowRunIdFromComment(comment);
            expect(result).toBe("9999999999");
        });
    });

    describe("Invalid or missing data", () => {
        it("should return null when comment is null", async () => {
            const result = await parseOutWorkflowRunIdFromComment(null);
            expect(result).toBeNull();
            expect(logger.warn).toHaveBeenCalledWith("No comment body found to parse workflow run ID");
        });

        it("should return null when comment is undefined", async () => {
            const result = await parseOutWorkflowRunIdFromComment(undefined);
            expect(result).toBeNull();
        });

        it("should return null when comment body is null", async () => {
            const comment = { body: null };
            const result = await parseOutWorkflowRunIdFromComment(comment);
            expect(result).toBeNull();
        });

        it("should return null when comment body is empty string", async () => {
            const comment = { body: "" };
            const result = await parseOutWorkflowRunIdFromComment(comment);
            expect(result).toBeNull();
            expect(logger.warn).toHaveBeenCalledWith("No comment body found to parse workflow run ID");
        });

        it("should return null when workflow run ID is not in comment", async () => {
            const comment = {
                body: "This is a comment without workflow run info"
            };
            
            const result = await parseOutWorkflowRunIdFromComment(comment);
            expect(result).toBeNull();
            expect(logger.warn).toHaveBeenCalledWith("Could not find workflow run ID in comment body");
        });
    });

    describe("Edge cases", () => {
        it("should return null when URL format is incorrect", async () => {
            const comment = {
                body: "Workflow run: https://github.com/org/repo/runs/12345678"
            };
            
            const result = await parseOutWorkflowRunIdFromComment(comment);
            expect(result).toBeNull();
        });

        it("should return null when workflow run ID is missing digits", async () => {
            const comment = {
                body: "Workflow run: https://github.com/org/repo/actions/runs/"
            };
            
            const result = await parseOutWorkflowRunIdFromComment(comment);
            expect(result).toBeNull();
        });

        it("should extract workflow run ID even with additional text after", async () => {
            const comment = {
                body: "Workflow run: https://github.com/org/repo/actions/runs/111111\n\nAdditional information here"
            };
            
            const result = await parseOutWorkflowRunIdFromComment(comment);
            expect(result).toBe("111111");
        });

        it("should extract workflow run ID even with additional text before", async () => {
            const comment = {
                body: "Some prefix text\nWorkflow run: https://github.com/org/repo/actions/runs/222222"
            };
            
            const result = await parseOutWorkflowRunIdFromComment(comment);
            expect(result).toBe("222222");
        });

        it("should extract first workflow run ID when multiple URLs present", async () => {
            const comment = {
                body: "Workflow run: https://github.com/org/repo/actions/runs/333333\nAnother: https://github.com/org/repo/actions/runs/444444"
            };
            
            const result = await parseOutWorkflowRunIdFromComment(comment);
            expect(result).toBe("333333");
        });
    });

    describe("Error handling", () => {
        it("should handle error gracefully and return null", async () => {
            const comment = {
                get body() {
                    throw new Error("Unexpected error");
                }
            };
            
            const result = await parseOutWorkflowRunIdFromComment(comment);
            expect(result).toBeNull();
            expect(logger.error).toHaveBeenCalledWith(
                "Error parsing workflow run ID from comment:",
                expect.any(Error)
            );
        });

        it("should handle non-string body gracefully", async () => {
            const comment = { body: 12345 };
            const result = await parseOutWorkflowRunIdFromComment(comment);
            expect(result).toBeNull();
        });
    });
});

describe('fixForScaFixIdsValidation', () => {
    const mockOctokit = {};
    const owner = 'test-owner';
    const originalRepo = 'test-repo';
    const workflow_run_id = '123456';
    const host = 'github.com';

    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe('createInvalidFixIdsMessage', () => {
        it('should create a properly formatted error message for single invalid Fix ID', async () => {
            const invalidFixIds = ['SCA-999-9999'];
            const comment_url = 'https://github.com/test/repo/issues/1#issuecomment-123';

            const message = await createInvalidFixIdsMessage(invalidFixIds, comment_url);

            expect(message).toContain('❌ Invalid Fix ID(s) provided');
            expect(message).toContain('• `SCA-999-9999`');
            expect(message).toContain('[View comment](https://github.com/test/repo/issues/1#issuecomment-123)');
            expect(message).toContain('**Expected format:**');
            expect(message).toContain('`@veracode-fix SCA-*`');
            expect(message).toContain('`@veracode-fix FIX_ID`');
        });

        it('should create a properly formatted error message for multiple invalid Fix IDs', async () => {
            const invalidFixIds = ['SCA-999-9999', 'SCA-888-8888', 'SCA-777-7777'];
            const comment_url = 'https://github.com/test/repo/issues/1#issuecomment-123';

            const message = await createInvalidFixIdsMessage(invalidFixIds, comment_url);

            expect(message).toContain('• `SCA-999-9999`');
            expect(message).toContain('• `SCA-888-8888`');
            expect(message).toContain('• `SCA-777-7777`');
            expect(message).toContain('The following Fix ID(s) were not found in the vulnerability listing:');
        });

        it('should include examples in the error message', async () => {
            const invalidFixIds = ['SCA-999-9999'];
            const comment_url = 'https://github.com/test/repo/issues/1#issuecomment-123';

            const message = await createInvalidFixIdsMessage(invalidFixIds, comment_url);

            expect(message).toContain('**Examples:**');
            expect(message).toContain('• `@veracode-fix SCA-*` (fix all issues)');
            expect(message).toContain('• `@veracode-fix SCA-122-2110` (fix specific issue using exact Fix ID from listing)');
            expect(message).toContain('• `@veracode-fix SCA-122-2110,SCA-104-39` (multiple issues)');
        });
    });

    describe('validateFixIdsAgainstVulnListing', () => {
        it('should return valid=true for SCA-* without validation', async () => {
            const parsed_user_comment = 'SCA-*';

            const result = await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(result).toEqual({ valid: true, invalidFixIds: [] });
            expect(logger.info).toHaveBeenCalledWith(
                expect.stringContaining('User requested to fix all issues (SCA-*)')
            );
            expect(listWorkflowRunArtifacts).not.toHaveBeenCalled();
        });

        it('should return valid=true when artifact not found (backward compatibility)', async () => {
            const parsed_user_comment = 'SCA-122-2110';

            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [],
                },
            });

            const result = await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(result).toEqual({ valid: true, invalidFixIds: [] });
            expect(logger.warn).toHaveBeenCalledWith(
                expect.stringContaining('SCA vuln listing artifact not found')
            );
            expect(downloadArtifact).not.toHaveBeenCalled();
        });

        it('should validate Fix IDs successfully when all are valid', async () => {
            const parsed_user_comment = 'SCA-122-2110,SCA-104-39';
            const mockArtifactId = 789;

            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: mockArtifactId, name: 'sca-vuln-listing-json' },
                    ],
                },
            });

            const vulnListingData = [
                { fix_id: 'SCA-122-2110', vulnerability: 'test-vuln-1' },
                { fix_id: 'SCA-104-39', vulnerability: 'test-vuln-2' },
                { fix_id: 'SCA-200-50', vulnerability: 'test-vuln-3' },
            ];

            downloadArtifact.mockResolvedValue({
                data: Buffer.from('mock zip data'),
            });

            fsExtra.existsSync.mockReturnValue(false);
            fsExtra.mkdirSync.mockReturnValue(undefined);
            fsExtra.writeFileSync.mockReturnValue(undefined);
            fsExtra.readFileSync.mockReturnValue(JSON.stringify(vulnListingData));
            fsExtra.rmSync.mockReturnValue(undefined);

            const mockZipInstance = {
                extractAllTo: jest.fn(),
            };
            AdmZip.mockImplementation(() => mockZipInstance);

            const result = await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(result).toEqual({ valid: true, invalidFixIds: [] });
            expect(logger.info).toHaveBeenCalledWith(
                expect.stringContaining('All Fix IDs validated successfully')
            );
            expect(listWorkflowRunArtifacts).toHaveBeenCalledWith(
                mockOctokit,
                owner,
                'veracode',
                workflow_run_id
            );
            expect(downloadArtifact).toHaveBeenCalledWith(
                mockOctokit,
                owner,
                'veracode',
                mockArtifactId,
                'zip'
            );
        });

        it('should return invalid Fix IDs when some are not found in listing', async () => {
            const parsed_user_comment = 'SCA-122-2110,SCA-999-9999,SCA-104-39';
            const mockArtifactId = 789;

            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: mockArtifactId, name: 'sca-vuln-listing-json' },
                    ],
                },
            });

            const vulnListingData = [
                { fix_id: 'SCA-122-2110', vulnerability: 'test-vuln-1' },
                { fix_id: 'SCA-104-39', vulnerability: 'test-vuln-2' },
            ];

            downloadArtifact.mockResolvedValue({
                data: Buffer.from('mock zip data'),
            });

            fsExtra.existsSync.mockReturnValue(false);
            fsExtra.mkdirSync.mockReturnValue(undefined);
            fsExtra.writeFileSync.mockReturnValue(undefined);
            fsExtra.readFileSync.mockReturnValue(JSON.stringify(vulnListingData));
            fsExtra.rmSync.mockReturnValue(undefined);

            const mockZipInstance = {
                extractAllTo: jest.fn(),
            };
            AdmZip.mockImplementation(() => mockZipInstance);

            const result = await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(result).toEqual({
                valid: false,
                invalidFixIds: ['SCA-999-9999'],
            });
            expect(logger.warn).toHaveBeenCalledWith(
                expect.stringContaining('Invalid Fix IDs found: SCA-999-9999')
            );
        });

        it('should return all Fix IDs as invalid when none match', async () => {
            const parsed_user_comment = 'SCA-999-9999,SCA-888-8888';
            const mockArtifactId = 789;

            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: mockArtifactId, name: 'sca-vuln-listing-json' },
                    ],
                },
            });

            const vulnListingData = [
                { fix_id: 'SCA-122-2110', vulnerability: 'test-vuln-1' },
                { fix_id: 'SCA-104-39', vulnerability: 'test-vuln-2' },
            ];

            downloadArtifact.mockResolvedValue({
                data: Buffer.from('mock zip data'),
            });

            fsExtra.existsSync.mockReturnValue(false);
            fsExtra.mkdirSync.mockReturnValue(undefined);
            fsExtra.writeFileSync.mockReturnValue(undefined);
            fsExtra.readFileSync.mockReturnValue(JSON.stringify(vulnListingData));
            fsExtra.rmSync.mockReturnValue(undefined);

            const mockZipInstance = {
                extractAllTo: jest.fn(),
            };
            AdmZip.mockImplementation(() => mockZipInstance);

            const result = await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(result).toEqual({
                valid: false,
                invalidFixIds: ['SCA-999-9999', 'SCA-888-8888'],
            });
        });

        it('should handle single Fix ID validation', async () => {
            const parsed_user_comment = 'SCA-122-2110';
            const mockArtifactId = 789;

            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: mockArtifactId, name: 'sca-vuln-listing-json' },
                    ],
                },
            });

            const vulnListingData = [
                { fix_id: 'SCA-122-2110', vulnerability: 'test-vuln-1' },
            ];

            downloadArtifact.mockResolvedValue({
                data: Buffer.from('mock zip data'),
            });

            fsExtra.existsSync.mockReturnValue(false);
            fsExtra.mkdirSync.mockReturnValue(undefined);
            fsExtra.writeFileSync.mockReturnValue(undefined);
            fsExtra.readFileSync.mockReturnValue(JSON.stringify(vulnListingData));
            fsExtra.rmSync.mockReturnValue(undefined);

            const mockZipInstance = {
                extractAllTo: jest.fn(),
            };
            AdmZip.mockImplementation(() => mockZipInstance);

            const result = await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(result).toEqual({ valid: true, invalidFixIds: [] });
        });

        it('should trim whitespace from Fix IDs', async () => {
            const parsed_user_comment = 'SCA-122-2110 , SCA-104-39 ';
            const mockArtifactId = 789;

            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: mockArtifactId, name: 'sca-vuln-listing-json' },
                    ],
                },
            });

            const vulnListingData = [
                { fix_id: 'SCA-122-2110', vulnerability: 'test-vuln-1' },
                { fix_id: 'SCA-104-39', vulnerability: 'test-vuln-2' },
            ];

            downloadArtifact.mockResolvedValue({
                data: Buffer.from('mock zip data'),
            });

            fsExtra.existsSync.mockReturnValue(false);
            fsExtra.mkdirSync.mockReturnValue(undefined);
            fsExtra.writeFileSync.mockReturnValue(undefined);
            fsExtra.readFileSync.mockReturnValue(JSON.stringify(vulnListingData));
            fsExtra.rmSync.mockReturnValue(undefined);

            const mockZipInstance = {
                extractAllTo: jest.fn(),
            };
            AdmZip.mockImplementation(() => mockZipInstance);

            const result = await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(result).toEqual({ valid: true, invalidFixIds: [] });
        });

        it('should create directory if it does not exist', async () => {
            const parsed_user_comment = 'SCA-122-2110';
            const mockArtifactId = 789;

            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: mockArtifactId, name: 'sca-vuln-listing-json' },
                    ],
                },
            });

            const vulnListingData = [
                { fix_id: 'SCA-122-2110', vulnerability: 'test-vuln-1' },
            ];

            downloadArtifact.mockResolvedValue({
                data: Buffer.from('mock zip data'),
            });

            fsExtra.existsSync.mockReturnValue(false);
            fsExtra.mkdirSync.mockReturnValue(undefined);
            fsExtra.writeFileSync.mockReturnValue(undefined);
            fsExtra.readFileSync.mockReturnValue(JSON.stringify(vulnListingData));
            fsExtra.rmSync.mockReturnValue(undefined);

            const mockZipInstance = {
                extractAllTo: jest.fn(),
            };
            AdmZip.mockImplementation(() => mockZipInstance);

            await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(fsExtra.existsSync).toHaveBeenCalled();
            expect(fsExtra.mkdirSync).toHaveBeenCalledWith(
                expect.stringContaining(artifact_folder),
                { recursive: true }
            );
        });

        it('should skip directory creation if it already exists', async () => {
            const parsed_user_comment = 'SCA-122-2110';
            const mockArtifactId = 789;

            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: mockArtifactId, name: 'sca-vuln-listing-json' },
                    ],
                },
            });

            const vulnListingData = [
                { fix_id: 'SCA-122-2110', vulnerability: 'test-vuln-1' },
            ];

            downloadArtifact.mockResolvedValue({
                data: Buffer.from('mock zip data'),
            });

            fsExtra.existsSync.mockReturnValue(true);
            fsExtra.writeFileSync.mockReturnValue(undefined);
            fsExtra.readFileSync.mockReturnValue(JSON.stringify(vulnListingData));
            fsExtra.rmSync.mockReturnValue(undefined);

            const mockZipInstance = {
                extractAllTo: jest.fn(),
            };
            AdmZip.mockImplementation(() => mockZipInstance);

            await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(fsExtra.existsSync).toHaveBeenCalled();
            expect(fsExtra.mkdirSync).not.toHaveBeenCalled();
        });

        it('should clean up temporary files after validation', async () => {
            const parsed_user_comment = 'SCA-122-2110';
            const mockArtifactId = 789;

            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: mockArtifactId, name: 'sca-vuln-listing-json' },
                    ],
                },
            });

            const vulnListingData = [
                { fix_id: 'SCA-122-2110', vulnerability: 'test-vuln-1' },
            ];

            downloadArtifact.mockResolvedValue({
                data: Buffer.from('mock zip data'),
            });

            fsExtra.existsSync.mockReturnValue(false);
            fsExtra.mkdirSync.mockReturnValue(undefined);
            fsExtra.writeFileSync.mockReturnValue(undefined);
            fsExtra.readFileSync.mockReturnValue(JSON.stringify(vulnListingData));
            fsExtra.rmSync.mockReturnValue(undefined);

            const mockZipInstance = {
                extractAllTo: jest.fn(),
            };
            AdmZip.mockImplementation(() => mockZipInstance);

            await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(fsExtra.rmSync).toHaveBeenCalledTimes(2);
            expect(fsExtra.rmSync).toHaveBeenCalledWith(
                expect.stringContaining(artifact_folder),
                { recursive: true, force: true }
            );
            expect(fsExtra.rmSync).toHaveBeenCalledWith(
                expect.stringContaining('.zip'),
                { force: true }
            );
        });

        it('should return valid=true on error (backward compatibility)', async () => {
            const parsed_user_comment = 'SCA-122-2110';
            const error = new Error('Network error');

            listWorkflowRunArtifacts.mockRejectedValue(error);

            const result = await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(result).toEqual({ valid: true, invalidFixIds: [] });
            expect(logger.error).toHaveBeenCalledWith(
                expect.stringContaining('Error validating Fix IDs')
            );
        });

        it('should handle artifact download error gracefully', async () => {
            const parsed_user_comment = 'SCA-122-2110';
            const mockArtifactId = 789;

            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: mockArtifactId, name: 'sca-vuln-listing-json' },
                    ],
                },
            });

            downloadArtifact.mockRejectedValue(new Error('Download failed'));

            const result = await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(result).toEqual({ valid: true, invalidFixIds: [] });
            expect(logger.error).toHaveBeenCalledWith(
                expect.stringContaining('Error validating Fix IDs')
            );
        });

        it('should handle JSON parsing error gracefully', async () => {
            const parsed_user_comment = 'SCA-122-2110';
            const mockArtifactId = 789;

            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: mockArtifactId, name: 'sca-vuln-listing-json' },
                    ],
                },
            });

            downloadArtifact.mockResolvedValue({
                data: Buffer.from('mock zip data'),
            });

            fsExtra.existsSync.mockReturnValue(false);
            fsExtra.mkdirSync.mockReturnValue(undefined);
            fsExtra.writeFileSync.mockReturnValue(undefined);
            fsExtra.readFileSync.mockReturnValue('invalid json');
            fsExtra.rmSync.mockReturnValue(undefined);

            const mockZipInstance = {
                extractAllTo: jest.fn(),
            };
            AdmZip.mockImplementation(() => mockZipInstance);

            const result = await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(result).toEqual({ valid: true, invalidFixIds: [] });
            expect(logger.error).toHaveBeenCalledWith(
                expect.stringContaining('Error validating Fix IDs')
            );
        });

        it('should handle zip extraction error gracefully', async () => {
            const parsed_user_comment = 'SCA-122-2110';
            const mockArtifactId = 789;

            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: mockArtifactId, name: 'sca-vuln-listing-json' },
                    ],
                },
            });

            downloadArtifact.mockResolvedValue({
                data: Buffer.from('mock zip data'),
            });

            fsExtra.existsSync.mockReturnValue(false);
            fsExtra.mkdirSync.mockReturnValue(undefined);
            fsExtra.writeFileSync.mockReturnValue(undefined);

            AdmZip.mockImplementation(() => {
                throw new Error('Invalid zip file');
            });

            const result = await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(result).toEqual({ valid: true, invalidFixIds: [] });
            expect(logger.error).toHaveBeenCalledWith(
                expect.stringContaining('Error validating Fix IDs')
            );
        });

        it('should handle empty vulnerability listing', async () => {
            const parsed_user_comment = 'SCA-122-2110';
            const mockArtifactId = 789;

            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: mockArtifactId, name: 'sca-vuln-listing-json' },
                    ],
                },
            });

            const vulnListingData = [];

            downloadArtifact.mockResolvedValue({
                data: Buffer.from('mock zip data'),
            });

            fsExtra.existsSync.mockReturnValue(false);
            fsExtra.mkdirSync.mockReturnValue(undefined);
            fsExtra.writeFileSync.mockReturnValue(undefined);
            fsExtra.readFileSync.mockReturnValue(JSON.stringify(vulnListingData));
            fsExtra.rmSync.mockReturnValue(undefined);

            const mockZipInstance = {
                extractAllTo: jest.fn(),
            };
            AdmZip.mockImplementation(() => mockZipInstance);

            const result = await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(result).toEqual({
                valid: false,
                invalidFixIds: ['SCA-122-2110'],
            });
        });

        it('should handle artifact without vulnerabilities', async () => {
            const parsed_user_comment = 'SCA-122-2110';
            const mockArtifactId = 789;

            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: 999, name: 'other-artifact' },
                    ],
                },
            });

            const result = await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(result).toEqual({ valid: true, invalidFixIds: [] });
            expect(logger.warn).toHaveBeenCalledWith(
                expect.stringContaining('SCA vuln listing artifact not found')
            );
            expect(downloadArtifact).not.toHaveBeenCalled();
        });

        it('should use correct artifact name for lookup', async () => {
            const parsed_user_comment = 'SCA-122-2110';

            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: 1, name: 'wrong-artifact' },
                        { id: 2, name: 'sca-vuln-listing-json' },
                        { id: 3, name: 'another-artifact' },
                    ],
                },
            });

            const vulnListingData = [
                { fix_id: 'SCA-122-2110', vulnerability: 'test-vuln-1' },
            ];

            downloadArtifact.mockResolvedValue({
                data: Buffer.from('mock zip data'),
            });

            fsExtra.existsSync.mockReturnValue(false);
            fsExtra.mkdirSync.mockReturnValue(undefined);
            fsExtra.writeFileSync.mockReturnValue(undefined);
            fsExtra.readFileSync.mockReturnValue(JSON.stringify(vulnListingData));
            fsExtra.rmSync.mockReturnValue(undefined);

            const mockZipInstance = {
                extractAllTo: jest.fn(),
            };
            AdmZip.mockImplementation(() => mockZipInstance);

            await validateFixIdsAgainstVulnListing(
                mockOctokit,
                owner,
                originalRepo,
                workflow_run_id,
                parsed_user_comment,
                host
            );

            expect(downloadArtifact).toHaveBeenCalledWith(
                mockOctokit,
                owner,
                'veracode',
                2,
                'zip'
            );
        });
    });

    describe('Integration: handleFixForScaComment with createInvalidFixIdsMessage', () => {
        it('should call createInvalidFixIdsMessage and post error comment when processing user comment with invalid Fix IDs', async () => {
            const mockOctokit = {};
            const comment_url = 'https://github.com/test-org/test-repo/issues/42#issuecomment-123';
            const mockArtifactId = 789;

            // Set up context
            const context = {
                octokit: mockOctokit,
                payload: {
                    repository: {
                        owner: { login: 'test-org' },
                        name: 'test-repo',
                    },
                    comment: {
                        id: 123,
                        html_url: comment_url,
                    },
                },
            };

            // Set up veracodeScanConfig
            const veracodeScanConfig = {
                fix_for_sca: {
                    pull_request: {
                        trigger: true,
                    },
                },
                break_build_on_error: false,
                break_build_policy_findings: false,
            };

            // Set up veracodeScans with invalid Fix ID
            const veracodeScans = [{
                execute: true,
                workflow_run_id: '12345',
                artifact_id: mockArtifactId,
                fix_sca_params: 'SCA-999-9999',
                issue_number: 42,
                branch: 'test-branch',
                sha: 'abc123',
            }];

            const defaultRunner = 'ubuntu-latest';
            const debug = false;
            const default_organization_repository_name = 'veracode';

            // Mock listWorkflowRunArtifacts
            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: mockArtifactId, name: 'sca-vuln-listing-json' },
                    ],
                },
            });

            // Mock vulnerability listing with valid Fix IDs (not including SCA-999-9999)
            const vulnListingData = [
                { fix_id: 'SCA-122-2110', vulnerability: 'test-vuln-1' },
                { fix_id: 'SCA-104-39', vulnerability: 'test-vuln-2' },
            ];

            downloadArtifact.mockResolvedValue({
                data: Buffer.from('mock zip data'),
            });

            fsExtra.existsSync.mockReturnValue(false);
            fsExtra.mkdirSync.mockReturnValue(undefined);
            fsExtra.writeFileSync.mockReturnValue(undefined);
            fsExtra.readFileSync.mockReturnValue(JSON.stringify(vulnListingData));
            fsExtra.rmSync.mockReturnValue(undefined);

            const mockZipInstance = {
                extractAllTo: jest.fn(),
            };
            AdmZip.mockImplementation(() => mockZipInstance);

            // Mock postComment
            postComment.mockResolvedValue({});

            // Call handleFixForScaComment
            const result = await issueEvents.handleFixForScaComment(
                context,
                'github.com',
                veracodeScanConfig,
                veracodeScans,
                defaultRunner,
                debug,
                default_organization_repository_name
            );

            // Verify that postComment was called with the error message
            expect(postComment).toHaveBeenCalledTimes(1);
            expect(postComment).toHaveBeenCalledWith(
                mockOctokit,
                'test-org',
                'test-repo',
                42,
                expect.stringContaining('❌ Invalid Fix ID(s) provided')
            );

            // Verify the error message contains expected content
            const errorMessage = postComment.mock.calls[0][4];
            expect(errorMessage).toContain('• `SCA-999-9999`');
            expect(errorMessage).toContain(comment_url);
            expect(errorMessage).toContain('The following Fix ID(s) were not found in the vulnerability listing:');
            expect(errorMessage).toContain('[View comment]');
            expect(errorMessage).toContain('**Examples:**');
            expect(errorMessage).toContain('`@veracode-fix SCA-*`');

            // Verify no dispatch events were created (validation failed)
            expect(result).toEqual([]);

            // Verify warning was logged
            expect(logger.warn).toHaveBeenCalledWith(
                expect.stringContaining('Fix ID validation failed for test-org/test-repo')
            );
        });

        it('should not call createInvalidFixIdsMessage or postComment when all Fix IDs are valid', async () => {
            const mockOctokit = {};
            const mockArtifactId = 789;

            // Set up context
            const context = {
                octokit: mockOctokit,
                payload: {
                    repository: {
                        owner: { login: 'test-org' },
                        name: 'test-repo',
                    },
                    comment: {
                        id: 123,
                        html_url: 'https://github.com/test-org/test-repo/issues/42#issuecomment-123',
                    },
                },
            };

            // Set up veracodeScanConfig
            const veracodeScanConfig = {
                fix_for_sca: {
                    pull_request: {
                        trigger: true,
                    },
                },
                break_build_on_error: false,
                break_build_policy_findings: false,
            };

            // Set up veracodeScans with VALID Fix ID
            const veracodeScans = [{
                execute: true,
                workflow_run_id: '12345',
                artifact_id: mockArtifactId,
                fix_sca_params: 'SCA-122-2110',
                issue_number: 42,
                branch: 'test-branch',
                sha: 'abc123',
            }];

            const defaultRunner = 'ubuntu-latest';
            const debug = false;
            const default_organization_repository_name = 'veracode';

            // Mock listWorkflowRunArtifacts
            listWorkflowRunArtifacts.mockResolvedValue({
                data: {
                    artifacts: [
                        { id: mockArtifactId, name: 'sca-vuln-listing-json' },
                    ],
                },
            });

            // Mock vulnerability listing that includes SCA-122-2110
            const vulnListingData = [
                { fix_id: 'SCA-122-2110', vulnerability: 'test-vuln-1' },
                { fix_id: 'SCA-104-39', vulnerability: 'test-vuln-2' },
            ];

            downloadArtifact.mockResolvedValue({
                data: Buffer.from('mock zip data'),
            });

            fsExtra.existsSync.mockReturnValue(false);
            fsExtra.mkdirSync.mockReturnValue(undefined);
            fsExtra.writeFileSync.mockReturnValue(undefined);
            fsExtra.readFileSync.mockReturnValue(JSON.stringify(vulnListingData));
            fsExtra.rmSync.mockReturnValue(undefined);

            const mockZipInstance = {
                extractAllTo: jest.fn(),
            };
            AdmZip.mockImplementation(() => mockZipInstance);

            // Mock postComment
            postComment.mockResolvedValue({});

            // Call handleFixForScaComment
            const result = await issueEvents.handleFixForScaComment(
                context,
                'github.com',
                veracodeScanConfig,
                veracodeScans,
                defaultRunner,
                debug,
                default_organization_repository_name
            );

            // Verify that postComment was NOT called (no error message needed)
            expect(postComment).not.toHaveBeenCalled();

            // Verify dispatch event was created successfully
            expect(result).toHaveLength(1);
            expect(result[0]).toMatchObject({
                event_type: 'veracode-fix-for-sca',
                issue_number: 42,
                workflow_run_id: '12345',
                artifact_id: mockArtifactId,
                fix_sca_params: 'SCA-122-2110',
            });

            // Verify no warning was logged
            expect(logger.warn).not.toHaveBeenCalledWith(
                expect.stringContaining('Fix ID validation failed')
            );
        });
    });
});