// Service to process GitHub webhooks and send analytics events to the Events API
const axios = require('axios');
const { randomUUID } = require('crypto');
const { loadSchemasSync, getSchemas } = require('./protobuf-wrapper');

// Cache for veracodeOrgId lookups to minimize DB calls
// Maps organizationId -> { veracodeOrgId, timestamp }
const veracodeOrgIdCache = new Map();
const CACHE_TTL_MS = 3600000; // 1 hour

class EventAnalyticsService {
  constructor() {
    // Analytics ingestion service endpoint (configure via environment variable)
    this.eventsApiUrl = process.env.EVENTS_API_URL || 'http://ingestion-service.analytics.svc.cluster.local:8080/analytics-ingestion/repo-tools';
  }

  /**
   * Get veracodeOrgId with caching to minimize DB calls
   * Caches "not found" results to avoid repeated DB queries
   * Does NOT cache DB errors so they are retried on next event
   * @param {string} organizationId - GitHub organization ID
   * @returns {Promise<string>} Veracode organization ID or empty string if not found or error
   */
  async getCachedVeracodeOrgId(organizationId) {
    if (!organizationId) {
      return '';
    }

    // Check cache first
    const cached = veracodeOrgIdCache.get(organizationId);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return cached.veracodeOrgId || '';
    }

    // Cache miss or expired - query PostgreSQL DB (lightweight query for single field)
    try {
      const { fetchVeracodeOrgIdByOrgId } = require('./dbServices');
      const veracodeOrgId = await fetchVeracodeOrgIdByOrgId(organizationId);

      // Cache the result (not found = empty string, but still cache to avoid repeated DB calls)
      // This way, if record doesn't exist, we don't keep querying the DB
      veracodeOrgIdCache.set(organizationId, {
        veracodeOrgId: veracodeOrgId || '',
        timestamp: Date.now()
      });

      return veracodeOrgId || '';
    } catch (error) {
      // DB error - return empty string but DON'T cache, so we retry on next event
      return '';
    }
  }

  /**
   * Process a GitHub webhook and send filtered data to Events API
   * @param {string} eventType - GitHub event type (push, pull_request, etc.)
   * @param {Object} webhookPayload - Raw GitHub webhook payload
   * @param {Object} veracodeScanConfigs - Optional veracode.yml configuration from dispatch-events
   * @param {string} triggerType - Optional trigger type (e.g., 'git', 'scheduled_scan')
   * @param {string} traceId - Optional trace ID for distributed tracing (generated if not provided)
   * @param {Error|Object} handlerError - Optional error object from handler execution
   * @param {boolean} isFixEvent - Optional flag indicating if this is a fix event (veracode-fix-for-sca)
   * @param {string} veracodeOrgId - Optional Veracode organization ID (looked up from cache/DB if not provided)
   * @param {string} sharedSpanId - Optional span ID shared across all scans from same webhook (generated if not provided)
   * @returns {Object} Response from Events API
   */
  async processGitHubWebhook(eventType, webhookPayload, veracodeScanConfigs, triggerType, traceId, handlerError, isFixEvent, veracodeOrgId, sharedSpanId) {
    try {

      // Load schemas (CommonJS, synchronous)
      const schemas = loadSchemasSync();

      // Step 1: Filter and extract only the data defined in our schema
      const filteredData = this.filterWebhookData(eventType, webhookPayload, handlerError, veracodeOrgId);
      // Attach veracodeScanConfigs if provided and extract workflow configuration
      if (veracodeScanConfigs) {
        filteredData.veracodeScanConfigs = veracodeScanConfigs;

        // Extract workflow configuration from veracodeScanConfigs
        // veracodeScanConfigs has structure like: { veracode_static_scan: { use_custom_workflow, ... } }
        const scanType = Object.keys(veracodeScanConfigs)[0];
        const scanConfig = veracodeScanConfigs[scanType];

        if (scanConfig) {


          // Extract runs_on from default or actions config
          const defaultRunsOn = veracodeScanConfigs?.["default"]?.runs_on || 'ubuntu-latest';
          const buildRunsOn = veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.runs_on || defaultRunsOn;
          const runsOnValue = Array.isArray(buildRunsOn) ? buildRunsOn[0] : buildRunsOn;

          // Extract packager image from veracode.yml actions section
          const packagerImage = veracodeScanConfigs?.["actions"]?.[scanType]?.["build"]?.packager_image;

          // Determine standardized scan type
          let normalizedScanType = 'none';
          if (veracodeScanConfigs.veracode_static_scan) normalizedScanType = 'sast-policy';
          else if (veracodeScanConfigs.veracode_sca_scan) normalizedScanType = 'sca';
          else if (veracodeScanConfigs.veracode_iac_secrets_scan) normalizedScanType = 'iac';

          filteredData.workflowConfiguration = {
            customWorkflow: scanConfig.use_custom_workflow || false,
            predependency: scanConfig.predependency || false,
            customImage: !!packagerImage && packagerImage !== '',
            imageName: packagerImage || 'registry.veracode.com/packager:latest',
            scanType: normalizedScanType,
            runner: {
              os: runsOnValue || 'ubuntu-latest',
              type: 'github-hosted'
            }
          };

        }
      }
      // Attach triggerType if provided
      if (triggerType) {
        filteredData.triggerType = triggerType;
        // Update triggerType in event-specific details
        if (filteredData.push) {
          filteredData.push.triggerType = triggerType;
        }
        if (filteredData.pullRequest) {
          filteredData.pullRequest.triggerType = triggerType;
        }
        if (filteredData.workflow) {
          filteredData.workflow.triggerType = triggerType;
        }
        if (filteredData.issue) {
          filteredData.issue.triggerType = triggerType;
        }
      }
      // Attach isFixEvent flag if this is a fix event
      if (isFixEvent) {
        filteredData.isFixEvent = true;
      }


      // Step 2: Create the protobuf message with filtered data
      const analyticsContextData = this.createAnalyticsContext(filteredData, schemas, traceId, sharedSpanId);
      const { metadata, context: analyticsContext, traceId: generatedTraceId, spanId: generatedSpanId } = analyticsContextData;

      // Step 3: Send to Events API as binary protobuf
      analyticsContextData.org = filteredData?.org?.orgLogin;
      analyticsContextData.repo = filteredData?.repo?.repoName;

      const response = await this.sendToEventsApi(analyticsContextData, generatedTraceId, eventType);

      if (response.status === 'sent' || response.statusCode === 200) {

      } else if (response.status === 'queued') {

      }
      return response;
    } catch (error) {
      console.error(`[ANALYTICS] Failed to process ${eventType} webhook:`, error.message);
      console.error(`[ANALYTICS] Error stack:`, error.stack);
      // Don't throw - analytics is supplementary
      return { status: 'error', message: error.message };
    }
  }

  /**
   * Normalize timestamp to ISO 8601 format
   * GitHub returns timestamps in mixed formats (Unix seconds or ISO 8601)
   * @param {string|number} timestamp - Timestamp in any format
   * @returns {string} ISO 8601 formatted timestamp
   */
  normalizeTimestamp(timestamp) {
    if (!timestamp) return '';

    // If already ISO 8601 format (contains 'T' or 'Z'), return as-is
    if (typeof timestamp === 'string' && (timestamp.includes('T') || timestamp.includes('Z'))) {
      return timestamp;
    }

    // If Unix timestamp (number or numeric string), convert to ISO 8601
    const timestampMs = typeof timestamp === 'string' ? parseInt(timestamp) * 1000 : timestamp * 1000;
    if (!isNaN(timestampMs) && timestampMs > 0) {
      return new Date(timestampMs).toISOString();
    }

    return '';
  }

  /**
   * Filter webhook data to only include fields defined in our schema
   * @param {string} eventType - Type of GitHub event
   * @param {Object} payload - Raw webhook payload
   * @param {Error|Object} handlerError - Optional error from handler execution
   * @param {string} veracodeOrgId - Optional pre-fetched Veracode organization ID
   * @returns {Object} Filtered data matching our schema
   */
  filterWebhookData(eventType, payload, handlerError, veracodeOrgId) {


    const filtered = {
      eventType,
      timestamp: new Date().toISOString(),
      veracodeOrgId: veracodeOrgId || ''
    };

    // Extract repository information (as defined in repo.proto)
    // NOTE: Using camelCase field names for protobuf compatibility
    if (payload.repository) {

      filtered.repo = {
        repoId: String(payload.repository.id),
        repoName: payload.repository.name,
        repoFullName: payload.repository.full_name,
        defaultBranch: payload.repository.default_branch || 'main',
        repoVisibility: payload.repository.private ? 'private' : 'public',
        repoUrl: payload.repository.html_url,
        language: payload.repository.language || '',
        isFork: payload.repository.fork || false,
        isArchived: payload.repository.archived || false,
        createdAt: this.normalizeTimestamp(payload.repository.created_at),
        updatedAt: this.normalizeTimestamp(payload.repository.updated_at),
        pushedAt: this.normalizeTimestamp(payload.repository.pushed_at),
        size: payload.repository.size || 0,
        stargazersCount: payload.repository.stargazers_count || 0,
        watchersCount: payload.repository.watchers_count || 0,
        forksCount: payload.repository.forks_count || 0,
        openIssuesCount: payload.repository.open_issues_count || 0
      };
    } else {

    }

    // Extract organization information (as defined in org.proto)
    // NOTE: Using camelCase field names for protobuf compatibility
    // GitHub has single-level hierarchy: org → namespace is empty
    let orgInfo = null;
    if (payload.organization) {

      orgInfo = {
        orgId: String(payload.organization.id),
        orgLogin: payload.organization.login,
        orgType: payload.organization.type || 'Organization',
        orgUrl: payload.organization.url || '',
        integrationType: 'github_cloud',
        namespaces: []
      };
    } else if (payload.installation?.account) {
      // For installation events, org info comes from installation.account

      orgInfo = {
        orgId: String(payload.installation.account.id),
        orgLogin: payload.installation.account.login,
        orgType: payload.installation.account.type || 'Organization',
        orgUrl: payload.installation.account.html_url || '',
        integrationType: 'github_cloud',
        namespaces: []
      };
    }

    filtered.org = orgInfo || {
      orgId: '',
      orgLogin: '',
      orgType: 'Organization',
      orgUrl: '',
      integrationType: 'github_cloud',
      namespaces: []
    };

    // GitHub has single-level hierarchy, so namespace is always empty for GitHub
    filtered.namespace = {
      namespaceId: '',
      namespaceName: '',
      namespaceType: '',
      namespaceUrl: '',
      namespacePath: '',
      metadata: {}
    };

    // Add sender info
    if (payload.sender) {
      filtered.actor_login = payload.sender.login;
      filtered.actor_id = String(payload.sender.id);
      filtered.actor_type = payload.sender.type || '';
    }

    // Extract event-specific data based on event type
    switch (eventType) {
      case 'push':
        filtered.push = {
          ref: payload.ref || '',
          beforeCommit: payload.before || '',
          afterCommit: payload.after || '',
          forced: payload.forced || false,
          created: payload.created || false,
          deleted: payload.deleted || false,
          commitsCount: payload.commits?.length || 0,
          distinctCommitsCount: payload.commits?.length || 0,
          headCommit: payload.commits?.[payload.commits.length - 1]?.id || '',
          headCommitMessage: (payload.commits?.[payload.commits.length - 1]?.message || '').substring(0, 1000),
          headCommitAuthor: payload.commits?.[payload.commits.length - 1]?.author?.name || '',
          headCommitTimestamp: payload.commits?.[payload.commits.length - 1]?.timestamp || '',
          actorEmail: payload.pusher?.email || '',
          triggerType: 'git'
        };
        break;

      case 'pull':
      case 'pull_request':
        filtered.pullRequest = {
          prState: payload.pull_request?.state || '',
          prMerged: payload.pull_request?.merged || false,
          prMergedAt: payload.pull_request?.merged_at || '',
          prCreatedAt: payload.pull_request?.created_at || '',
          prClosedAt: payload.pull_request?.closed_at || '',
          headBranch: payload.pull_request?.head?.ref || '',
          headSha: payload.pull_request?.head?.sha || '',
          baseBranch: payload.pull_request?.base?.ref || '',
          baseSha: payload.pull_request?.base?.sha || '',
          commitsCount: payload.pull_request?.commits || 0,
          additions: payload.pull_request?.additions || 0,
          deletions: payload.pull_request?.deletions || 0,
          changedFiles: payload.pull_request?.changed_files || 0,
          triggerType: 'git'
        };
        break;

      case 'workflow_run':
      case 'workflow_run.completed':
      case 'workflow_completed':
        // For workflow_completed from check_run events, extract from check_run fields
        // For workflow_run events, extract from workflow_run fields
        filtered.workflow = {
          workflowId: String(payload.workflow?.id || payload.workflow_run?.workflow_id || payload.check_run?.id || ''),
          workflowName: payload.workflow?.name || payload.check_run?.name || '',
          workflowRunNumber: payload.workflow_run?.run_number || 0,
          workflowStatus: payload.workflow_run?.status || payload.check_run?.status || '',
          workflowConclusion: payload.workflow_run?.conclusion || payload.check_run?.conclusion || '',
          workflowStartedAt: payload.workflow_run?.created_at || payload.check_run?.started_at || '',
          workflowCompletedAt: payload.workflow_run?.updated_at || payload.check_run?.completed_at || '',
          workflowEvent: payload.workflow_run?.event || '',
          commitId: payload.workflow_run?.head_commit?.id || payload.check_run?.head_sha || '',
          branch: payload.workflow_run?.head_branch || payload.check_run?.check_suite?.head_branch || '',
          triggeredBy: payload.sender?.login || '',
          triggeringActorLogin: payload.sender?.login || '',
          triggeringActorId: String(payload.sender?.id || ''),
          pipelineTriggered: false,
          pullRequestNumber: 0,
          pullRequestId: '',
          headBranch: payload.workflow_run?.head_branch || payload.check_run?.check_suite?.head_branch || '',
          baseBranch: '',
          workflowRunId: String(payload.workflow_run?.id || payload.check_run?.id || ''),
          triggerType: 'git'
        };
        // Capture status and conclusion at root level for context proto fields
        filtered.workflowStatus = payload.workflow_run?.status || '';
        filtered.workflowConclusion = payload.workflow_run?.conclusion || '';

        // If workflow failed/errored, capture failure reason
        if (payload.workflow_run?.conclusion === 'failure' || payload.workflow_run?.conclusion === 'error') {
          filtered.workflowFailureReason = this.extractWorkflowFailureReason(payload);
        }
        break;

      case 'issue':
      case 'issues':
        filtered.issue = {
          issueTitle: payload.issue?.title || '',
          issueState: payload.issue?.state || '',
          issueLocked: payload.issue?.locked || false,
          issueAuthorAssociation: payload.issue?.author_association || '',
          issueCreatedAt: payload.issue?.created_at || '',
          issueUpdatedAt: payload.issue?.updated_at || '',
          issueClosedAt: payload.issue?.closed_at || '',
          issueComments: payload.issue?.comments || 0,
          issueHasSubIssues: false,
          issueBlockedByCount: 0,
          issueBlockingCount: 0,
          triggerType: 'git'
        };
        break;

      case 'workflow_completed':
      case 'check_run':
      case 'check_run.completed':
        filtered.checkRun = {
          checkRunId: String(payload.check_run?.id || ''),
          checkRunName: payload.check_run?.name || '',
          checkRunStatus: payload.check_run?.status || '',
          checkRunConclusion: payload.check_run?.conclusion || '',
          checkRunStartedAt: payload.check_run?.started_at || '',
          checkRunCompletedAt: payload.check_run?.completed_at || '',
          headSha: payload.check_run?.head_sha || '',
          externalId: payload.check_run?.external_id || '',
          checkSuiteId: String(payload.check_run?.check_suite?.id || ''),
          checkSuiteConclusion: payload.check_run?.check_suite?.conclusion || ''
        };
        // Capture status/conclusion at root level for context proto fields
        filtered.checkRunStatus = payload.check_run?.status || '';
        filtered.checkRunConclusion = payload.check_run?.conclusion || '';
        break;

      case 'installation':
      case 'installation_repositories':
        // Extract app permissions (convert to flat object if available)
        const appPermissions = payload.installation?.permissions || {};

        // Extract subscribed events
        const subscribedEvents = Array.isArray(payload.installation?.events)
          ? payload.installation.events
          : [];

        // Count repositories
        const repositoriesCount = Array.isArray(payload.repositories)
          ? payload.repositories.length
          : 0;

        filtered.installation = {
          installationId: String(payload.installation?.id || ''),
          appId: String(payload.installation?.app_id || ''),
          appSlug: payload.installation?.app_slug || '',
          clientId: '', // GitHub doesn't provide this in webhook
          targetId: String(payload.installation?.target_id || payload.installation?.account?.id || ''),
          targetType: payload.installation?.target_type || payload.installation?.account?.type || '',
          repositorySelection: payload.installation?.repository_selection || '',
          createdAt: payload.installation?.created_at || '',
          updatedAt: payload.installation?.updated_at || '',
          suspended: payload.installation?.suspended_by ? true : false,
          repositoriesCount: repositoriesCount,
          hasMultipleSingleFiles: payload.installation?.has_multiple_single_files || false,
          appPermissions: appPermissions,
          subscribedEvents: subscribedEvents
        };
        break;
    }

    // Add sender information
    if (payload.sender) {
      filtered.sender = {
        id: String(payload.sender.id),
        login: payload.sender.login,
        type: payload.sender.type
      };
    }

    // Extract workflow configuration if available (for push, pull_request, workflow_completed)
    // Can come from payload or from veracodeScanConfigs if available
    if (payload.workflow_configuration || filtered.veracodeScanConfigs) {
      const scanConfigs = filtered.veracodeScanConfigs || {};

      // Determine scan type from config
      let scanType = 'none';
      if (scanConfigs.veracode_static_scan) scanType = 'sast-policy';
      else if (scanConfigs.veracode_sca_scan) scanType = 'sca';
      else if (scanConfigs.veracode_iac_secrets_scan) scanType = 'policy';

      // Extract runner configuration - first try actions config, then default, then fallback
      const activeScanType = Object.keys(scanConfigs).find(k => k.startsWith('veracode_'));
      const runsOn = scanConfigs.actions?.[activeScanType]?.build?.runs_on
                     || scanConfigs.default?.runs_on
                     || 'ubuntu-latest';

      // Get packager image if custom - check multiple possible locations
      // Make sure to filter out empty strings - they are falsy but can still be set
      let packagerImage = scanConfigs[activeScanType]?.packager_image;
      if (!packagerImage || packagerImage === '') {
        packagerImage = scanConfigs.actions?.[activeScanType]?.build?.packager_image;
      }
      if (!packagerImage || packagerImage === '') {
        packagerImage = scanConfigs.packager_image;
      }
      if (!packagerImage || packagerImage === '') {
        packagerImage = process.env.DEFAULT_PACKAGER_IMAGE;
      }
      if (!packagerImage || packagerImage === '') {
        packagerImage = 'registry.veracode.com/packager:latest'; // Hardcoded default
      }

      filtered.workflowConfiguration = {
        customWorkflow: scanConfigs.use_custom_workflow && scanConfigs.use_custom_workflow !== 'ENTER_WORKFLOW_NAME' ? true : false,
        predependency: payload.workflow_configuration?.predependency || false,
        customImage: !!packagerImage && packagerImage !== '',
        imageName: packagerImage && packagerImage !== '' ? packagerImage : 'registry.veracode.com/packager:latest', // Hardcoded fallback
        scanType: scanType,
        triggerType: filtered.triggerType || 'git',
        runner: {
          os: Array.isArray(runsOn) ? runsOn[0] : runsOn,
          type: 'github-hosted'
        }
      };
    }

    // Capture handler errors if provided
    if (handlerError) {

      const errorCode = handlerError.code || handlerError.statusCode || 'HANDLER_ERROR';
      const errorMessage = handlerError.message || String(handlerError);

      filtered.errorDetails = {
        error_code: String(errorCode),
        error_message: errorMessage,
        error_stack: handlerError.stack ? handlerError.stack.split('\n')[0] : ''
      };

    }

    return filtered;
  }

  /**
   * Create the protobuf analytics context from filtered data
   * @param {Object} filteredData - Filtered webhook data
   * @param {Object} schemas - Loaded protobuf schemas module
   * @param {string} sharedTraceId - Optional shared trace ID for multiple events from same webhook
   * @returns {Object} Protobuf message instance ready for binary serialization
   */
  createAnalyticsContext(filteredData, schemas, sharedTraceId, sharedSpanId) {
    if (!schemas || !schemas.RepoToolsContextSchema) {
      throw new Error('RepoToolsContextSchema not available');
    }

    try {



      if (filteredData.push) {

      }
      if (filteredData.workflowConfiguration) {

      }

      const { RepoToolsContextSchema, create } = schemas;

      if (!create) {
        throw new Error('create() function not available from schemas');
      }

      // Build context object - start with required fields
      const traceId = randomUUID(); // Each scan gets unique trace ID
      const spanId = sharedSpanId || randomUUID(); // Use shared span ID from webhook, or generate new one

      // Get enum values from schemas
      const { ScmType, ScmLocation } = schemas;



      // Map event types to backend SOURCE_ constants
      const sourceMap = {
        'push': 'SOURCE_PUSH',
        'pull': 'SOURCE_PULL_REQUEST',
        'issue': 'SOURCE_ISSUE',
        'workflow_completed': 'SOURCE_WORKFLOW_COMPLETED',
        'installation': 'SOURCE_INSTALLATION'
      };
      const mappedSource = sourceMap[filteredData.eventType] || filteredData.eventType;

      const contextData = {
        source: mappedSource,
        version: '1.0.0',
        authentication: 'github-app',
        veracodeOrgId: filteredData.veracodeOrgId,
        scmType: ScmType.GITHUB,
        scmLocation: ScmLocation.CLOUD,
        scmUrl: filteredData.repo?.repoUrl || filteredData.org?.orgUrl || '',
        repoToolsEnabled: true,
        repo: filteredData.repo || {},
        org: filteredData.org || {},
        namespace: filteredData.namespace,
        // Add status and conclusion for workflow_run.completed events
        ...(filteredData.workflowStatus ? { status: filteredData.workflowStatus } : {}),
        ...(filteredData.workflowConclusion ? { conclusion: filteredData.workflowConclusion } : {}),
        eventDetails: {
          eventType: filteredData.eventType,
          action: filteredData.eventType,
          timestamp: filteredData.timestamp,
          actorLogin: filteredData.actor_login || '',
          actorId: filteredData.actor_id || '',
          actorType: filteredData.actor_type || '',
          eventNumber: 0,
          isFixEvent: filteredData.isFixEvent || false,
          // oneof field mapping - use discriminated union format as required by protobuf generated TypeScript
          ...(filteredData.push ? { specific: { case: 'push', value: filteredData.push } } : {}),
          ...(filteredData.pullRequest ? {
            specific: {
              case: 'pullRequest',
              value: (() => {
                if (filteredData.eventType === 'pull' && filteredData.pullRequest.triggerType) {

                }
                return filteredData.pullRequest;
              })()
            }
          } : {}),
          ...(filteredData.workflow ? { specific: { case: 'workflow', value: filteredData.workflow } } : {}),
          ...(filteredData.issue ? { specific: { case: 'issue', value: filteredData.issue } } : {}),
          ...(filteredData.installation ? { specific: { case: 'installation', value: filteredData.installation } } : {})
        }
      };

      // Add workflowConfiguration if available (for push, pullRequest, workflow_completed events)
      if (filteredData.workflowConfiguration) {
        contextData.workflowConfiguration = {
          customWorkflow: filteredData.workflowConfiguration.customWorkflow || false,
          predependency: filteredData.workflowConfiguration.predependency || false,
          customImage: filteredData.workflowConfiguration.customImage || false,
          imageName: filteredData.workflowConfiguration.imageName || '',
          scanType: filteredData.workflowConfiguration.scanType || '',
          runner: {
            os: filteredData.workflowConfiguration.runner?.os || '',
            type: filteredData.workflowConfiguration.runner?.type || ''
          }
        };
      }

      // Note: errorDetails are NOT added to context (RepoToolsContext)
      // They are captured only in EventMetadata per schema design

      // Create RepoToolsContext
      const analyticsContext = create(RepoToolsContextSchema, contextData);

      // Create EventMetadata
      const { EventMetadataSchema } = schemas;
      if (!EventMetadataSchema) {
        throw new Error('EventMetadataSchema not available');
      }

      const eventMetadataData = {
        id: randomUUID(),
        name: filteredData.eventType || 'unknown',
        spanId: spanId,
        timestamp: filteredData.timestamp || new Date().toISOString(),
        traceId: traceId,
        executionTime: 0,
        source: 'repo_tools',
        ...(filteredData.errorDetails ? {
          errorDetails: {
            errorCode: filteredData.errorDetails.error_code || '',
            errorMessage: filteredData.errorDetails.error_message || ''
          }
        } : (filteredData.workflowFailureReason ? {
          errorDetails: {
            errorCode: 'WORKFLOW_FAILURE',
            errorMessage: filteredData.workflowFailureReason
          }
        } : {}))
      };

      const eventMetadata = create(EventMetadataSchema, eventMetadataData);

      // Return both metadata and context
      return {
        metadata: eventMetadata,
        context: analyticsContext,
        traceId,
        spanId
      };
    } catch (error) {
      console.error(`[ANALYTICS] Error creating protobuf context:`, error.message);
      throw error;
    }
  }

  /**
   * Send the analytics event to the Events API as protobuf binary
   * @param {Object} analyticsContext - Protobuf message instance
   * @param {string} traceId - Trace ID for logging
   * @returns {Object} API response
   */
  async sendToEventsApi(analyticsData, traceIdParam, eventType) {
    const { metadata, context, spanId, org, repo, traceId } = analyticsData;
    // Use traceId from analyticsData, fallback to parameter if not provided
    const finalTraceId = traceId || traceIdParam;
    try {
      const { toBinary } = require('@bufbuild/protobuf');
      const schemas = getSchemas();

      // Create Event object with both metadata and context
      const { EventSchema } = schemas;
      if (!EventSchema) {
        throw new Error('EventSchema not available');
      }

      const eventData = {
        event: metadata,
        context: context,
        data: {}
      };

      // Log metadata on single line (for Datadog compatibility)


      // Log context on single line (for Datadog compatibility)



      const event = schemas.create(EventSchema, eventData);
      // Serialize the protobuf message to binary
      const binaryData = toBinary(EventSchema, event);
      // Log the final analytics payload being sent
      const logger = require('../utils/logging');
      const response = await axios.post(
        this.eventsApiUrl,
        Buffer.from(binaryData),
        {
          headers: {
            'Content-Type': 'application/protobuf'
          },
          timeout: 5000
        }
      );

      // Log generic message about which event and org was sent
      if (org) {
        const repoStr = repo ? `${repo}` : 'all-repos';
        console.log(`✅ [ANALYTICS] ${eventType} event analytics sent for ${org}/${repoStr} to Events API | statusCode: ${response.status} | traceId: ${finalTraceId} | spanId: ${spanId}`);
      }
      return { status: 'sent', message: 'Event sent to analytics API', statusCode: response.status, traceId: finalTraceId, spanId };
    } catch (error) {
      // Log but don't fail - analytics is supplementary
      if (error.code === 'ENOTFOUND' || error.code === 'ECONNREFUSED') {
        return { status: 'queued', reason: 'Events API unavailable' };
      }
      if (error.response?.status) {
        console.error(` [ANALYTICS] Failed to send event. HTTP ${error.response.status}:`, error.message, `| traceId: ${finalTraceId} | spanId: ${spanId}`);
        console.error(`[ANALYTICS] Backend error response:`, error.response?.data ? JSON.stringify(error.response.data) : 'No response body');
      } else {
        console.error(`[ANALYTICS] Failed to send event (${error.code}):`, error.message, `| traceId: ${finalTraceId} | spanId: ${spanId}`);
      }
      return { status: 'error', reason: error.message };
    }
  }

  /**
   * Get Veracode org ID for a GitHub installation
   * This should look up the mapping from your database
   */
  /**
   * Extract failure reason from workflow_run payload
   * Attempts to identify common failure causes (missing secrets, etc.)
   * @param {Object} payload - workflow_run webhook payload
   * @returns {string} Failure reason description
   */
  extractWorkflowFailureReason(payload) {
    // Common failure indicators in workflow payload
    const workflowName = payload.workflow?.name || '';
    const workflowPath = payload.workflow?.path || '';

    // Check if it's a Veracode scan workflow with missing secrets
    if (workflowName.includes('veracode') || workflowPath.includes('veracode')) {
      return 'Veracode workflow failed - possible missing VERACODE_API_ID or VERACODE_API_KEY secrets';
    }

    // Generic failure
    return `Workflow "${workflowName}" failed with conclusion: ${payload.workflow_run?.conclusion}`;
  }
}

module.exports = EventAnalyticsService;