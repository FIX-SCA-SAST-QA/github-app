// Set required environment variables before importing modules
process.env.KAFKA_CLIENT_ID = 'test-client';
process.env.KAFKA_BROKERS = 'localhost:9092';
process.env.KAFKA_TOPIC = 'test-topic';

// Mock app-config before any imports
jest.mock('../src/app-config', () => jest.fn(() => {
  // Generate a test RSA private key for signature testing inside the mock factory
  const crypto = require('crypto');
  const { privateKey: mockTestPrivateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  
  return {
    defaultOrganisationRepositoryName: 'veracode-workflow',
    github_hostName: 'github.com',
    cacheKeyExpiration: 43200,
    cacheCleanForExpiredKeys: 120,
    signaturePrivateKey: Buffer.from(mockTestPrivateKey).toString('base64'),
    dbConfig: {
      host: 'localhost',
      port: 5432,
      user: 'test',
      password: 'test',
      database: 'test'
    }
  };
}));

const { processScaVulnListingArtifacts, completedRun, formatVulnerabilityListing, createSignatureFromComment } = require('../src/handlers/workflow-run');
const { postComment, listWorkflowRunArtifacts } = require('../src/services/github-client');
const { downloadArtifact } = require('../src/services/github-client');
const { readVeracodeConfigFile } = require('../src/utils/util');
const fs = require('fs-extra');
const AdmZip = require('adm-zip');

jest.mock('../src/services/github-client');
jest.mock('../src/utils/util');
jest.mock('fs-extra');
jest.mock('adm-zip');
jest.mock('../src/services/check-services/update-checks-with-artifact');
jest.mock('../src/services/dbServices');
jest.mock('../src/services/service');

describe('processScaVulnListingArtifacts', () => {
  const mockContext = {
    octokit: {},
    payload: {
      action: 'completed',
      workflow_run: {
        name: 'Software Composition Analysis - test',
        status: 'completed',
        conclusion: 'success',
        html_url: 'https://github.com/testOwner/testRepo/actions/runs/12345'
      },
      repository: {
        owner: { login: 'testOwner' },
        name: 'testRepo',
        has_pull_requests: true
      },
      installation: {
        id: 12345
      }
    }
  };

  const mockArtifacts = {
    artifacts: [
      {
        id: 123,
        name: 'workflow-metadata'
      },
      {
        id: 456,
        name: 'sca-vuln-listing-json'
      }
    ]
  };

  const mockMetadata = {
    repository_owner: 'skimMlik',
    repository_name: 'SnakeYAML-CVE-2022-1471-POC',
    branch: 'SAI-1181',
    check_run_id: '65042244678',
    pull_request: {
      num: '9'
    }
  };

  beforeEach(() => {
    jest.clearAllMocks();
    fs.promises = { rm: jest.fn().mockResolvedValue(undefined) };
  });

  const mockVulnListing = [
    {
      fix_id: 'SCA-1325-133',
      library_name: 'snakeyaml',
      ulv: 'maven:org.yaml:snakeyaml:1.33:',
      version: '1.33',
      cves: [
        {
          cve: '2022-1471',
          severity: 'Critical'
        }
      ],
      transitive: false
    }
  ];

  beforeEach(() => {
    jest.clearAllMocks();

    // Mock fs operations
    fs.existsSync = jest.fn().mockReturnValue(false);
    fs.mkdirSync = jest.fn();
    fs.writeFileSync = jest.fn();
    fs.readFileSync = jest.fn()
      .mockReturnValueOnce(JSON.stringify(mockMetadata))
      .mockReturnValueOnce(JSON.stringify(mockVulnListing));
    fs.rm = jest.fn();

    // Mock AdmZip with getEntries for new extraction logic
    const mockZip = {
      extractAllTo: jest.fn(),
      getEntries: jest.fn().mockReturnValue([
        {
          isDirectory: false,
          entryName: 'workflow-metadata.json',
          getData: jest.fn().mockReturnValue(Buffer.from(JSON.stringify(mockMetadata)))
        },
        {
          isDirectory: false,
          entryName: 'veracode-cli.vuln.listing.json',
          getData: jest.fn().mockReturnValue(Buffer.from(JSON.stringify(mockVulnListing)))
        }
      ])
    };
    AdmZip.mockImplementation(() => mockZip);

    // Mock downloadArtifact
    downloadArtifact.mockResolvedValue({
      data: Buffer.from('mock data')
    });

    // Mock postComment
    postComment.mockResolvedValue({ status: 201 });

    // Mock readVeracodeConfigFile to enable SCA Fix by default
    readVeracodeConfigFile.mockResolvedValue({
      veracode_sca_scan: {
        fix_for_sca: {
          pull_request: {
            trigger: true
          }
        }
      }
    });
  });

  test('should process artifacts and post comment when both artifacts are found', async () => {
    await processScaVulnListingArtifacts(
      mockArtifacts,
      mockContext,
      'testOwner',
      'testRepo',
      'github.com'
    );

    expect(downloadArtifact).toHaveBeenCalledTimes(2);
    expect(postComment).toHaveBeenCalledWith(
      mockContext.octokit,
      'skimMlik',
      'SnakeYAML-CVE-2022-1471-POC',
      9,
      expect.stringContaining('🔒 Veracode SCA Vulnerability List')
    );
  });

  test('should return null when metadata artifact is not found', async () => {
    const artifactsWithoutMetadata = {
      artifacts: [
        {
          id: 456,
          name: 'sca-vuln-listing-json'
        }
      ]
    };

    const result = await processScaVulnListingArtifacts(
      artifactsWithoutMetadata,
      mockContext,
      'testOwner',
      'testRepo',
      'github.com'
    );

    expect(result).toBeNull();
    expect(postComment).not.toHaveBeenCalled();
  });

  test('should return null when json artifact is not found', async () => {
    const artifactsWithoutJson = {
      artifacts: [
        {
          id: 123,
          name: 'workflow-metadata'
        }
      ]
    };

    const result = await processScaVulnListingArtifacts(
      artifactsWithoutJson,
      mockContext,
      'testOwner',
      'testRepo',
      'github.com'
    );

    expect(result).toBeNull();
    expect(postComment).not.toHaveBeenCalled();
  });

  test('should create directory if it does not exist', async () => {
    fs.existsSync.mockReturnValue(false);

    await processScaVulnListingArtifacts(
      mockArtifacts,
      mockContext,
      'testOwner',
      'testRepo',
      'github.com'
    );

    expect(fs.mkdirSync).toHaveBeenCalledWith(
      expect.stringContaining('testOwner-testRepo'),
      { recursive: true }
    );
  });

  test('should clean up temporary files after processing', async () => {
    await processScaVulnListingArtifacts(
      mockArtifacts,
      mockContext,
      'testOwner',
      'testRepo',
      'github.com'
    );

    expect(fs.promises.rm).toHaveBeenCalledTimes(3); // destination dir + 2 zip files
  });

  test('should handle errors and clean up', async () => {
    downloadArtifact.mockRejectedValueOnce(new Error('Download failed'));
    fs.existsSync.mockReturnValue(true);

    await expect(
      processScaVulnListingArtifacts(
        mockArtifacts,
        mockContext,
        'testOwner',
        'testRepo',
        'github.com'
      )
    ).rejects.toThrow('Download failed');

    expect(fs.promises.rm).toHaveBeenCalledWith(
      expect.stringContaining('testOwner-testRepo'),
      { recursive: true, force: true }
    );
  });
});

describe('formatVulnerabilityListing integration tests', () => {
  const mockContext = {
    octokit: {},
    payload: {
      action: 'completed',
      workflow_run: {
        name: 'Software Composition Analysis - test',
        status: 'completed',
        conclusion: 'success',
        html_url: 'https://github.com/testOwner/testRepo/actions/runs/12345'
      },
      repository: {
        owner: { login: 'testOwner' },
        name: 'testRepo',
        has_pull_requests: true
      },
      installation: {
        id: 12345
      }
    }
  };

  beforeEach(() => {
    jest.clearAllMocks();
    fs.existsSync = jest.fn().mockReturnValue(false);
    fs.mkdirSync = jest.fn();
    fs.writeFileSync = jest.fn();
    fs.rm = jest.fn();

    const mockZip = {
      extractAllTo: jest.fn(),
      getEntries: jest.fn().mockReturnValue([
        {
          isDirectory: false,
          entryName: 'workflow-metadata.json',
          getData: jest.fn().mockReturnValue(Buffer.from('{}'))
        },
        {
          isDirectory: false,
          entryName: 'veracode-cli.vuln.listing.json',
          getData: jest.fn().mockReturnValue(Buffer.from('[]'))
        }
      ])
    };
    AdmZip.mockImplementation(() => mockZip);
    downloadArtifact.mockResolvedValue({ data: Buffer.from('mock data') });
    postComment.mockResolvedValue({ status: 201 });

    // Mock readVeracodeConfigFile to enable SCA Fix by default
    readVeracodeConfigFile.mockResolvedValue({
      veracode_sca_scan: {
        fix_for_sca: {
          pull_request: {
            trigger: true
          }
        }
      }
    });
  });

  test('should format single critical vulnerability with proper emoji and link', async () => {
    const mockMetadata = {
      repository_owner: 'test',
      repository_name: 'repo',
      branch: 'SAI-1181',
      check_run_id: '65042244678',
      pull_request: { num: '1' }
    };

    const mockVulnData = [
      {
        fix_id: 'SCA-1325-133',
        library_name: 'snakeyaml',
        version: '1.33',
        cves: [{ cve: '2022-1471', severity: 'Critical' }]
      }
    ];

    fs.readFileSync = jest.fn()
      .mockReturnValueOnce(JSON.stringify(mockMetadata))
      .mockReturnValueOnce(JSON.stringify(mockVulnData));

    const mockArtifacts = {
      artifacts: [
        { id: 123, name: 'workflow-metadata' },
        { id: 456, name: 'sca-vuln-listing-json' }
      ]
    };

    await processScaVulnListingArtifacts(mockArtifacts, mockContext, 'test', 'repo', 'github.com');

    const commentCall = postComment.mock.calls[0];
    const commentBody = commentCall[4];

    expect(commentBody).toContain('🔒 Veracode SCA Vulnerability List');
    expect(commentBody).toContain('**Total Libraries with Vulnerabilities:** 1');
    expect(commentBody).toContain('**Total CVEs:** 1');
    expect(commentBody).toContain('🔴 Critical: 1');
    expect(commentBody).toContain('`SCA-1325-133`');
    expect(commentBody).toContain('snakeyaml v1.33');
    expect(commentBody).toContain('🔴 [CVE-2022-1471](https://nvd.nist.gov/vuln/detail/CVE-2022-1471)');
  });

  test('should format multiple CVEs with different severities', async () => {
    const mockMetadata = {
      repository_owner: 'test',
      repository_name: 'repo',
      branch: 'SAI-1181',
      check_run_id: '65042244678',
      pull_request: { num: '1' }
    };

    const mockVulnData = [
      {
        fix_id: 'SCA-163-1217',
        library_name: 'log4j',
        version: '1.2.17',
        cves: [
          { cve: '2019-17571', severity: 'Critical' },
          { cve: '2021-4104', severity: 'High' },
          { cve: '2022-23307', severity: 'High' },
          { cve: '2023-26464', severity: 'Medium' }
        ]
      }
    ];

    fs.readFileSync = jest.fn()
      .mockReturnValueOnce(JSON.stringify(mockMetadata))
      .mockReturnValueOnce(JSON.stringify(mockVulnData));

    const mockArtifacts = {
      artifacts: [
        { id: 123, name: 'workflow-metadata' },
        { id: 456, name: 'sca-vuln-listing-json' }
      ]
    };

    await processScaVulnListingArtifacts(mockArtifacts, mockContext, 'test', 'repo', 'github.com');

    const commentBody = postComment.mock.calls[0][4];

    expect(commentBody).toContain('🔴 Critical: 1');
    expect(commentBody).toContain('🟠 High: 2');
    expect(commentBody).toContain('🟡 Medium: 1');
    expect(commentBody).toContain('log4j v1.2.17');
    expect(commentBody).toContain('[CVE-2019-17571]');
    expect(commentBody).toContain('[CVE-2021-4104]');
  });

  test('should show "...and X more" when more than 10 CVEs', async () => {
    const mockMetadata = {
      repository_owner: 'test',
      repository_name: 'repo',
      branch: 'SAI-1181',
      check_run_id: '65042244678',
      pull_request: { num: '1' }
    };

    const cves = Array.from({ length: 15 }, (_, i) => ({
      cve: `2023-${10000 + i}`,
      severity: 'Medium'
    }));

    const mockVulnData = [
      {
        fix_id: 'SCA-999-999',
        library_name: 'vulnerable-lib',
        version: '1.0.0',
        cves: cves
      }
    ];

    fs.readFileSync = jest.fn()
      .mockReturnValueOnce(JSON.stringify(mockMetadata))
      .mockReturnValueOnce(JSON.stringify(mockVulnData));

    const mockArtifacts = {
      artifacts: [
        { id: 123, name: 'workflow-metadata' },
        { id: 456, name: 'sca-vuln-listing-json' }
      ]
    };

    await processScaVulnListingArtifacts(mockArtifacts, mockContext, 'test', 'repo', 'github.com');

    const commentBody = postComment.mock.calls[0][4];

    expect(commentBody).toContain('...and 5 more');
  });

  test('should handle empty vulnerability list', async () => {
    const mockMetadata = {
      repository_owner: 'test',
      repository_name: 'repo',
      branch: 'SAI-1181',
      check_run_id: '65042244678',
      pull_request: { num: '1' }
    };

    fs.readFileSync = jest.fn()
      .mockReturnValueOnce(JSON.stringify(mockMetadata))
      .mockReturnValueOnce(JSON.stringify([]));

    const mockArtifacts = {
      artifacts: [
        { id: 123, name: 'workflow-metadata' },
        { id: 456, name: 'sca-vuln-listing-json' }
      ]
    };

    await processScaVulnListingArtifacts(mockArtifacts, mockContext, 'test', 'repo', 'github.com');

    const commentBody = postComment.mock.calls[0][4];

    expect(commentBody).toContain('✅ **No vulnerabilities found!**');
  });
});

describe('Workflow run SCA Fix conditions', () => {
  const headers = { 'x-github-enterprise-host': 'github.com' };

  beforeEach(() => {
    jest.clearAllMocks();
    
    // Create proper metadata with required fields to prevent substring errors
    const mockWorkflowMetadata = {
      repository_owner: 'test',
      repository_name: 'repo',
      branch: 'main',
      check_run_id: '123456',
      check_run_type: 'veracode-sca-scan', // Required field to prevent substring error
      sha: 'abc123'
    };
    
    // Return workflow-metadata artifact to avoid retry logic
    listWorkflowRunArtifacts.mockResolvedValue({
      data: {
        total_count: 1,
        artifacts: [{ id: 999, name: 'workflow-metadata' }]
      }
    });
    downloadArtifact.mockResolvedValue({ data: Buffer.from('{}') });
    fs.existsSync = jest.fn().mockReturnValue(false);
    fs.mkdirSync = jest.fn();
    fs.writeFileSync = jest.fn();
    fs.readFileSync = jest.fn().mockReturnValue(JSON.stringify(mockWorkflowMetadata));
    fs.rm = jest.fn();
    const mockZip = {
      extractAllTo: jest.fn(),
      getEntries: jest.fn().mockReturnValue([
        {
          isDirectory: false,
          entryName: 'workflow-metadata.json',
          getData: jest.fn().mockReturnValue(Buffer.from(JSON.stringify(mockWorkflowMetadata)))
        }
      ])
    };
    AdmZip.mockImplementation(() => mockZip);
  });

  test('should NOT process when workflow name does not start with "Software Composition Analysis -"', async () => {
    const context = {
      octokit: {},
      payload: {
        action: 'completed',
        workflow_run: {
          id: 123,
          name: 'Different Workflow',
          status: 'completed',
          conclusion: 'success'
        },
        repository: {
          owner: { login: 'test' },
          name: 'repo',
          has_pull_requests: true
        }
      }
    };

    await completedRun(context, headers);

    expect(readVeracodeConfigFile).not.toHaveBeenCalled();
  });

  test('should NOT process when action is not "completed"', async () => {
    const context = {
      octokit: {},
      payload: {
        action: 'in_progress',
        workflow_run: {
          id: 123,
          name: 'Software Composition Analysis - test',
          status: 'in_progress',
          conclusion: null
        },
        repository: {
          owner: { login: 'test' },
          name: 'repo',
          has_pull_requests: true
        }
      }
    };

    await completedRun(context, headers);

    expect(readVeracodeConfigFile).not.toHaveBeenCalled();
  });

  test('should NOT process when conclusion is not "success"', async () => {
    const context = {
      octokit: {},
      payload: {
        action: 'completed',
        workflow_run: {
          id: 123,
          name: 'Software Composition Analysis - test',
          status: 'completed',
          conclusion: 'failure'
        },
        repository: {
          owner: { login: 'test' },
          name: 'repo',
          has_pull_requests: true
        }
      }
    };

    await completedRun(context, headers);

    expect(readVeracodeConfigFile).not.toHaveBeenCalled();
  });

  test('should NOT process when repository.has_pull_requests is false', async () => {
    const context = {
      octokit: {},
      payload: {
        action: 'completed',
        workflow_run: {
          id: 123,
          name: 'Software Composition Analysis - test',
          status: 'completed',
          conclusion: 'success'
        },
        repository: {
          owner: { login: 'test' },
          name: 'repo',
          has_pull_requests: false
        }
      }
    };

    await completedRun(context, headers);

    expect(readVeracodeConfigFile).not.toHaveBeenCalled();
  });

  test('should NOT process when veracode_sca_scan.fix_for_sca.pull_request.trigger is false', async () => {
    const context = {
      octokit: {},
      payload: {
        action: 'completed',
        workflow_run: {
          id: 123,
          name: 'Software Composition Analysis - test',
          status: 'completed',
          conclusion: 'success'
        },
        repository: {
          owner: { login: 'test' },
          name: 'repo',
          has_pull_requests: true
        }
      }
    };

    readVeracodeConfigFile.mockResolvedValue({
      veracode_sca_scan: {
        fix_for_sca: {
          pull_request: {
            trigger: false
          }
        }
      }
    });

    listWorkflowRunArtifacts.mockResolvedValue({
      data: {
        total_count: 2,
        artifacts: [
          { id: 1, name: 'workflow-metadata' },
          { id: 2, name: 'sca-vuln-listing-json' }
        ]
      }
    });

    downloadArtifact.mockResolvedValue({ data: Buffer.from('test') });
    fs.existsSync = jest.fn().mockReturnValue(false);
    fs.mkdirSync = jest.fn();
    fs.writeFileSync = jest.fn();
    fs.readFileSync = jest.fn().mockReturnValue(JSON.stringify({
      repository_owner: 'test',
      repository_name: 'repo',
      branch: 'main',
      check_run_id: '123456',
      check_run_type: 'veracode-sca-scan',
      sha: 'abc123'
    }));
    fs.rm = jest.fn();

    await completedRun(context, headers);

    // processScaVulnListingArtifacts should not be called
    expect(postComment).not.toHaveBeenCalled();
  });
});

describe('formatVulnerabilityListing tests', () => {
  const workflowUrl = 'https://github.com/test-org/test-repo/actions/runs/12345678';

  test('should include workflow_html_url in the formatted response', () => {
    const vulnData = [
      {
        fix_id: 'SCA-123-456',
        library_name: 'test-library',
        version: '1.0.0',
        cves: [{ cve: '2023-12345', severity: 'High' }]
      }
    ];

    const result = formatVulnerabilityListing(vulnData, workflowUrl);

    expect(result).toContain(`Workflow run: ${workflowUrl}`);
  });
});

describe('createSignatureFromComment function tests', () => {
  const crypto = require('crypto');
  
  // Generate a valid test private key
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });

  const testMarkdown = '## Test Markdown\nThis is a test comment with vulnerabilities.';

  test('should generate a signature that is a hex string', () => {
    const signature = createSignatureFromComment(testMarkdown, privateKey);

    // Verify signature is a non-empty string
    expect(typeof signature).toBe('string');
    expect(signature.length).toBeGreaterThan(0);

    // Verify signature is in hex format (only contains 0-9 and a-f)
    expect(/^[0-9a-f]*$/.test(signature)).toBe(true);
  });

  test('should generate different signatures for different markdown content', () => {
    const markdown1 = 'This is markdown content 1';
    const markdown2 = 'This is markdown content 2';

    const signature1 = createSignatureFromComment(markdown1, privateKey);
    const signature2 = createSignatureFromComment(markdown2, privateKey);

    expect(signature1).not.toEqual(signature2);
  });

  test('should handle empty markdown string', () => {
    const emptyMarkdown = '';

    const signature = createSignatureFromComment(emptyMarkdown, privateKey);

    expect(typeof signature).toBe('string');
    expect(signature.length).toBeGreaterThan(0);
    expect(/^[0-9a-f]*$/.test(signature)).toBe(true);
  });

  test('should handle markdown with special characters', () => {
    const specialMarkdown = '## 🔒 Veracode SCA Vulnerability List\n\n- 🔴 Critical\n- 🟠 High\n- 🟡 Medium';

    const signature = createSignatureFromComment(specialMarkdown, privateKey);

    expect(typeof signature).toBe('string');
    expect(signature.length).toBeGreaterThan(0);
    expect(/^[0-9a-f]*$/.test(signature)).toBe(true);
  });

  test('should return empty string on invalid private key', () => {
    const invalidPrivateKey = 'not a valid key';

    const signature = createSignatureFromComment(testMarkdown, invalidPrivateKey);

    expect(typeof signature).toBe('string');
    // When error occurs, it should return empty string
    expect(signature).toBe('');
  });
});
