// Set up AWS environment variables before any imports
process.env.AWS_REGION = 'us-east-1';
process.env.AWS_S3_BUCKET_NAME = 'test-bucket';
process.env.AWS_SQS_QUEUE_NAME = 'test-queue';

const {createBuildWorkflowJobLogMessage} = require("../src/utils/sqsMessages");
const context = require("./fixtures/workflow-job-completed.json");
const {ScmEnum} = require("@repo-tools/repo-tools-ci-kafka");
const appConfig = require("../src/app-config");

// Mock AWS config
jest.mock('../src/utils/awsConfig', () => ({
    s3Client: {
        send: jest.fn()
    },
    sqsClient: {
        send: jest.fn()
    },
    bucketName: 'test-bucket',
    queueName: 'test-queue',
    region: 'us-east-1'
}));
describe("sqsMessages", () => {

    describe("createBuildWorkflowJobLogMessage", () => {
        it("Should create build log messages ", () => {

            const s3KeyLogFile = 'testKay';
            const veracodeOrgUUId = 'test_UUId';
            const payload = context.payload;
            const parsedPayload = createBuildWorkflowJobLogMessage(payload.workflow_job, payload.repository, payload.installation, payload.organization, s3KeyLogFile, veracodeOrgUUId);

            console.log(JSON.stringify(parsedPayload));
            expect(parsedPayload).toHaveProperty("scmApplication");
            expect(parsedPayload).toHaveProperty("repo");
            expect(parsedPayload).toHaveProperty("workflowJob");
            expect(parsedPayload).toHaveProperty("logFileS3");

            expect(parsedPayload.scmApplication).toHaveProperty("scm", ScmEnum.GitHub);
            expect(parsedPayload.scmApplication).toHaveProperty("scmAppInstallId", payload.installation.id);
            expect(parsedPayload.scmApplication).toHaveProperty("scmOrgId", payload.organization.id);
            expect(parsedPayload.scmApplication).toHaveProperty("scmOrgName",payload.organization.login);
            expect(parsedPayload.scmApplication).toHaveProperty("organizationId", veracodeOrgUUId);

            expect(parsedPayload.repo).toHaveProperty("name", payload.repository.full_name);
            expect(parsedPayload.repo).toHaveProperty("scmRepoId", payload.repository.id);
            expect(parsedPayload.repo).toHaveProperty("scmUrl", payload.repository.html_url);
            expect(parsedPayload.repo).toHaveProperty("defaultBranch", payload.repository.default_branch);

            expect(parsedPayload.workflowJob).toHaveProperty("id", payload.workflow_job.id);
            expect(parsedPayload.workflowJob).toHaveProperty("run_id", payload.workflow_job.run_id);
            expect(parsedPayload.workflowJob).toHaveProperty("branch", payload.workflow_job.head_branch);
            expect(parsedPayload.workflowJob).toHaveProperty("name", payload.workflow_job.workflow_name);
            expect(parsedPayload.workflowJob).toHaveProperty("conclusion", payload.workflow_job.conclusion);
            expect(parsedPayload.workflowJob).toHaveProperty("startedAt", payload.workflow_job.started_at);
            expect(parsedPayload.workflowJob).toHaveProperty("completedAt", payload.workflow_job.completed_at);
            expect(parsedPayload.workflowJob).toHaveProperty("sha", payload.workflow_job.head_sha);
            expect(parsedPayload.workflowJob).toHaveProperty("status", payload.workflow_job.status);
            expect(parsedPayload.workflowJob).toHaveProperty("buildJobUrl", payload.workflow_job.html_url);

            expect(parsedPayload.logFileS3).toHaveProperty("bucketId", );
            expect(parsedPayload.logFileS3).toHaveProperty("key", s3KeyLogFile);


        });

    });
});