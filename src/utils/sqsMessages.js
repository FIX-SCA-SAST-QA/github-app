const appConfig = require("../app-config");
const {ScmEnum} = require("@repo-tools/repo-tools-ci-kafka");
const {bucketName} = require('../utils/awsConfig');


/**
 * Creates an `ScmApplication` from the given GitHub webhook data.
 * @param {*} installationData the installation data from a GitHub webhook event
 * @param {*} orgData the organization data from a GitHub webhook event
 * @param {*} organizationId the UUId of veracode organization
 * @returns an `ScmApplication`
 */
const createScmApplication = (installationData, orgData, organizationId) => {
    return {
        scm: ScmEnum.GitHub,
        scmAppInstallId: installationData.id,
        scmOrgId: orgData.id,
        scmOrgName: orgData.login,
        organizationId: organizationId,
    };
};

/**
 * Creates a SQS message for a AWS s3 log file  from the given data.
 * @param {*} wfJob workflow job data from a GitHub webhook event
 * @param {*} repoData the repo data from a GitHub webhook event
 * @param {*} installationData the installation data from a GitHub webhook event
 * @param {*} orgData the organization data from a GitHub webhook event
 * @param {*} s3KeyLogFile the log file key in AWS S3 bucket
 * @param {*} organizationId the UUId of veracode organization
 * @returns a SQS message for a workflow job
 */
const createBuildWorkflowJobLogMessage = (wfJob, repoData, installationData, orgData, s3KeyLogFile, organizationId) => {
    const scmApplication = createScmApplication(installationData, orgData, organizationId);
    const repo = createRepo(repoData);
    const workflowJob = createWorkflowJob(wfJob);
    const logFileS3 = createLogFileMessage(bucketName, s3KeyLogFile);
    return {scmApplication, repo, workflowJob, logFileS3};
};

/**
 * Creates a SQS message from the given AWS S3 file key data.
 * @param {*} bucketId the AWS S3 bucket name
 * @param {*} fileS3Key the file key in AWS S3 bucket
 * @returns a `Repo`
 */
const createLogFileMessage = (bucketId, fileS3Key) => {
    return {
        bucketId: bucketId,
        key: fileS3Key,
    };
};

/**
 * Creates a `Repo` from the given GitHub webhook data.
 * @param {*} repoData the repo data from a GitHub webhook event
 * @returns a `Repo`
 */
const createRepo = (repoData) => {
    return {
        name: repoData.full_name,
        scmRepoId: repoData.id,
        scmUrl: repoData.html_url !== undefined ? repoData.html_url : appConfig().github_host + "/" + repoData.full_name,
        defaultBranch: repoData.default_branch,
    };
};


/**
 * Creates a `Workflow Job` from the given GitHub webhook data.
 * @param {*} workflowJob the scan data from a GitHub webhook event.
 * @returns a `job`
 */
const createWorkflowJob = (workflowJob) => {
    return {
        id: workflowJob.id,
        run_id: workflowJob.run_id,
        branch: workflowJob.head_branch,
        name: workflowJob.workflow_name,
        conclusion: workflowJob.conclusion,
        startedAt: workflowJob.started_at,
        completedAt: workflowJob.completed_at,
        sha: workflowJob.head_sha,
        status: workflowJob.status,
        buildJobUrl: workflowJob.html_url,
    };
}

module.exports = {
    createBuildWorkflowJobLogMessage,
};