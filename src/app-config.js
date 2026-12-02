module.exports = appConfig;

function appConfig() {
  return {
    // the app name appears in the list of pull request checks. We make it
    // configurable so we can deploy multiple versions that can be used side-by-side
    name: process.env.APP_NAME || "Veracode App",
    appPort: process.env.APP_PORT || 3000,
    logLevel: process.env.LOG_LEVEL || 'info',
    defaultOrganisationRepository: process.env.DEFAULT_ORGANISATION_REPOSITORY || 'github-actions-integration',
    defaultOrganisationRepositoryName: process.env.DEFAULT_ORGANISATION_REPOSITORY_NAME || 'veracode',
    veracodeOrganisationAccount: process.env.VERACODE_ORGANISATION_ACCOUNT || 'veracode',
    defaultBranch: process.env.DEFAULT_BRANCH ?? 'main',
    prBranch: process.env.PR_BRANCH ?? 'add-veracode-config',
    veracodeConfigFile: process.env.VERACODE_CONFIG_FILE ?? 'veracode.yml',
    gitHubApiVersion: process.env.GITHUB_API_VERSION ?? '2022-11-28',
    repoGroupConfigFile: process.env.VERACODE_REPO_GROUP_CONFIG_FILE || 'repo_list.yml',
    policyNames: ['Veracode Recommended Medium + SCA', 'Veracode Transitional High', 'Veracode Recommended Mobile Policy', 'Veracode Recommended Very High + SCA', 'Veracode Recommended High + SCA'], 
    github_host: 'https://github.com',
    github_api_hostName: 'api.github.com',
    github_hostName: 'github.com',
    importUrl: process.env.GHES_WORKFLOW_REPO_URL || "https://github.com/veracode/ghes-actions-integration.git",
    importGithubCloudUrl: process.env.GH_CLOUD_WORKFLOW_REPO_URL || "https://github.com/veracode/github-actions-integration.git",
    veracodeRepoDescription: "Veracode Workflow Integration Repository",
    veracodeRepoCommitMsg: "Sync workflow files",
    policy_key: 'policy:',
    sca_supported_languages: ['Java', 'Kotlin', 'JavaScript', 'TypeScript', 'Python', 'C#', 'PHP', 'Ruby', 'Go', 'Scala', 'Swift'],
    build_runs_on: process.env.DEFAULT_BUILD_RUNS_ON || 'ubuntu-latest',
    build_packager_image: process.env.SCM_PACKAGING_DOCKER_VERSION || 'veracode/scm-packaging:5.0.0',
    ruby_version: process.env.DEFAULT_RUBY_VERSION || '3.3.4',
    bundle_version: process.env.DEFAULT_BUNDLE_VERSION || '2.5.7',
    cacheKeyExpiration: process.env.CACHE_KEY_EXPIRATION ?? 43200,
    cacheCleanForExpiredKeys: process.env.CACHE_CLEAN_FOR_EXPIRED_KEYS ?? 120,
    veracodeUsBaseUri: 'api.veracode.com',//ToDo: We need to update this URL
    veracodeComBaseUri: 'api.veracode.com',
    veracodeEuBaseUri: 'api.veracode.eu',
    selfUserUri: '/api/authn/v2/users/self',
    encryption_secret: process.env.ENCRYPTION_SECRETE ?? 'D57BE1C3-223D-49CE-A62C-8CF5DADC',
    dbConfig: {
      user: process.env.POSTGRES_DB_USER || "postgres",
      host: process.env.POSTGRES_DB_HOST || "localhost",
      database: process.env.POSTGRES_DB_NAME || "github_integration_tool_dev",
      password: process.env.POSTGRES_DB_PASSWORD || "admin",
      port: parseInt(process.env.POSTGRES_DB_PORT || '5432', 10),
      max: parseInt(process.env.POSTGRES_DB_MAX_CONNNECTION || '20', 10), // Limit max connections (tune: postgres max_connections / pod replicas)
      idleTimeoutMillis: parseInt(process.env.POSTGRES_DB_IDLE_TIMEOUTMILLIS || '30000', 10), // Auto-close idle connections after 30s
      connectionTimeoutMillis: parseInt(process.env.POSTGRES_DB_CONNECTION_TIMEOUTMILLIS || '2000', 10), // Fail fast if DB is unresponsive
    },
    databaseSecretKey: process.env.DATABASE_SECRET_KEY || '0123456789abcdef0123456789abcdef',
    authorizationScheme: process.env.VERACODE_HMAC_SHA_256 || "VERACODE-HMAC-SHA-256",
    requestVersion: process.env.VERACODE_REQUEST_VERSION || "vcode_request_version_1",
    nonceSize: process.env.NONCE_SIZE || 16,
    veracodeScanConfig: {
      scaAgentUsUrl: "https://sca-api.veracode.us",
      scaAgentEuUrl: "https://sca-api.veracode.eu",
      scaAgentCommercialUrl: "https://sca-api.veracode.com",
    },
    socketTimeOutForNsLookup: 3000,
    principalValue: process.env.PRINCIPAL_OVERRIDE || '',
    scm:'Github',
    onPremApiPath: '/api/v3',//ToDo: we should take it from the database (host table)
    githubCloudApiPath: 'api.github.com',
    githubDomain: 'github.com',
    removalTime : process.env.REMOVAL_TIME || new Date(Date.now() - 60 * 60 * 1000), // Can be configured using env variable, default is 1 hour
    deletionInterval: process.env.DELETION_INTERVAL || 60 * 60 * 1000, // Interval for running the deletion job, default is 1 hour
    enableLiteAnalytics: process.env.ENABLE_LITE_ANALYTICS === 'true', // Record partial scan data (dispatch/completion times), disabled by default
    excludeFromUpdate: [".git", ".gitignore", "README.md"],
    defaultRunner: process.env.DEFAULT_RUNNER || 'ubuntu-latest',
    scanTypeVeracodeKeys: ['veracode_static_scan', 'veracode_sca_scan', 'veracode_iac_secrets_scan'],
    signaturePrivateKey: process.env.SIGNATURE_PRIVATE_KEY,
    app_slug: 'veracode-workflow-app',
    commonBackendURL: process.env.COMMON_BACKEND_URL,
    installationManagerUri: '/api/v1/installation-manager',
    uninstallationManagerUri: '/api/v1/uninstallation-manager',
    updateScanStatusUri: '/api/v1/completeScan',
    repoToolsCiServiceUrl: process.env.REPO_TOOLS_CI_SERVICE_URL,
    orgsUri: '/repo-tools-ci/link/orgs'
  };
}