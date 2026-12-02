// Example: Using the generated protobuf types for analytics events
// This service demonstrates how to use the schema-repoanalytics package

// Import the generated types from your private registry
// These are the TypeScript definitions generated from the .proto files
const {
  RepoToolsContext,
  Source,
  ScmType,
  ScmLocation,
  RepoInfo,
  OrgInfo,
  EventDetails,
  WorkflowConfiguration
} = require('@repo-tools/schema-repoanalytics');

class AnalyticsService {
  constructor() {
    // Initialize any analytics backend connections (e.g., Kafka, SQS, etc.)
    this.initialized = true;
  }

  /**
   * Create a RepoTools context for analytics events
   * @param {Object} params - Parameters for creating the analytics context
   */
  createAnalyticsContext(params) {
    const {
      veracodeOrgId,
      repoUrl,
      orgName,
      eventType,
      workflowConfig
    } = params;

    // Create a new RepoToolsContext using the generated protobuf class
    const context = new RepoToolsContext({
      // Source enum - indicates this event comes from Repo Tools backend
      source: Source.SOURCE_REPO_TOOLS,

      // Version of the service (could be from package.json)
      version: '1.0.0',

      // Authentication method used
      authentication: 'github-app',

      // Veracode org UUID (required)
      veracode_org_id: veracodeOrgId,

      // SCM type enum
      scm_type: ScmType.SCM_TYPE_GITHUB,

      // SCM location enum
      scm_location: ScmLocation.SCM_LOCATION_CLOUD,

      // Full URL to the SCM organization
      scm_url: repoUrl, // e.g., "github.com/my-org"

      // Whether Repo Tools is enabled
      repo_tools_enabled: true,

      // Nested message types
      repo: this.createRepoInfo(params),
      org: this.createOrgInfo(orgName),
      event_details: this.createEventDetails(eventType, params),

      // Optional workflow configuration (only for workflow_completed events)
      workflow_configuration: workflowConfig
    });

    return context;
  }

  /**
   * Create RepoInfo message
   */
  createRepoInfo(params) {
    const { repoName, repoId, defaultBranch, isPrivate } = params;

    return new RepoInfo({
      id: repoId,
      name: repoName,
      default_branch: defaultBranch || 'main',
      is_private: isPrivate
    });
  }

  /**
   * Create OrgInfo message
   */
  createOrgInfo(orgName) {
    return new OrgInfo({
      name: orgName,
      // Add other org fields as defined in your .proto
    });
  }

  /**
   * Create EventDetails for different event types
   */
  createEventDetails(eventType, params) {
    // This would create the specific event details
    // based on the event type (push, PR, workflow completed, etc.)
    return new EventDetails({
      event_type: eventType,
      timestamp: new Date().toISOString(),
      // ... other fields based on the protobuf definition
    });
  }

  /**
   * Send an analytics event for a GitHub webhook
   * @param {Object} githubEvent - The webhook event from GitHub
   * @param {Object} installation - GitHub App installation details
   */
  async sendGitHubWebhookAnalytics(githubEvent, installation) {
    try {
      // Extract relevant data from the GitHub webhook payload
      const { repository, organization, action } = githubEvent;

      // Create the analytics context using generated protobuf classes
      const analyticsContext = this.createAnalyticsContext({
        veracodeOrgId: installation.veracode_org_id, // from your DB/config
        repoUrl: repository.html_url,
        repoName: repository.name,
        repoId: repository.id.toString(),
        defaultBranch: repository.default_branch,
        isPrivate: repository.private,
        orgName: organization?.login,
        eventType: githubEvent.event_type || action
      });

      // Serialize the message to binary protobuf format
      const binaryData = analyticsContext.toBinary();

      // Send to your analytics backend (Kafka, SQS, etc.)
      await this.sendToAnalyticsPipeline(binaryData);

      return { success: true, messageSize: binaryData.length };
    } catch (error) {
      console.error('Failed to send analytics:', error);
      throw error;
    }
  }

  /**
   * Send the serialized protobuf message to your analytics pipeline
   * @param {Uint8Array} binaryData - Serialized protobuf message
   */
  async sendToAnalyticsPipeline(binaryData) {
    // Example: Send to Kafka (you already have kafkajs in dependencies)
    // This is where you'd actually send the binary protobuf data

    // const kafka = require('kafkajs');
    // await producer.send({
    //   topic: 'repotools-analytics',
    //   messages: [{
    //     key: 'github-webhook',
    //     value: Buffer.from(binaryData),
    //     headers: {
    //       'content-type': 'application/x-protobuf'
    //     }
    //   }]
    // });

    console.log(`Sending ${binaryData.length} bytes to analytics pipeline`);
  }

  /**
   * Example: Deserialize a protobuf message received from a queue/stream
   */
  async handleIncomingAnalyticsMessage(binaryData) {
    try {
      // Deserialize binary protobuf back to object
      const context = RepoToolsContext.fromBinary(binaryData);

      // Now you can access all typed fields
      console.log('Received analytics event:', {
        source: context.source,
        veracodeOrgId: context.veracode_org_id,
        scmType: context.scm_type,
        repoName: context.repo?.name,
        // ... process the event
      });

      return context;
    } catch (error) {
      console.error('Failed to deserialize analytics message:', error);
      throw error;
    }
  }
}

module.exports = AnalyticsService;