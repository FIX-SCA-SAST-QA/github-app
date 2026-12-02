const logger = require('../utils/logging');
const {downloadJobLogsForWorkflowRun} = require('../services/github-client');
const {createBuildWorkflowJobLogMessage} = require("../utils/sqsMessages");
const {uploadFileToS3} = require('../services/s3Service');
const {sendMessageToSqs} = require("../services/sqsService");
const {getOrgIdByScmAppId} = require("../services/mongoService");
const {bucketName,queueName} = require("../utils/awsConfig");
const retry = require('retry');
const {ScmEnum} = require("@repo-tools/repo-tools-ci-kafka");
const {shouldRunForRepository, getRepoGroupConfig} = require("../utils/util");
const appConfig = require("../app-config");


async function completedJob(context, headers) {
    const host = headers["x-github-enterprise-host"] || appConfig().github_hostName;

    const repositoryOwner = context.payload.repository.owner.login;
    const repositoryName = context.payload.repository.name;
    const jobId = context.payload.workflow_job.id;
    const status = context.payload.workflow_job.status;
    const conclusion = context.payload.workflow_job.conclusion;
    const scmAppInstallId = context.payload.installation.id;

    const default_organization_repository_name = appConfig().defaultOrganisationRepositoryName;
    const repoGroupConfig = await getRepoGroupConfig(context.octokit, repositoryOwner, default_organization_repository_name, host);
    const excludedRepositories = [default_organization_repository_name, ...(repoGroupConfig?.exclude_repos ?? [])];

    if (!shouldRunForRepository(repositoryName, repoGroupConfig?.include_repos, excludedRepositories, host)) {
        logger.info(`Skipping processing as ${repositoryOwner}/${repositoryName} analytics_repo: ${repositoryName}  mentioned in excluded repository config for the analytics_host: ${host}`);
        return;
    }
    try {
        if (!(status === 'completed' && conclusion === 'success')) {
            return;
        }
        if (repositoryName === 'veracode') {
            return;
        }
        let veracodeOrgUUId;
        try {
            veracodeOrgUUId = await getOrgIdByScmAppId(scmAppInstallId);
        } catch (error) {
            logger.error(`Error while fetching veracode Org UUId | Error: ${error} for the analytics_host: ${host}`);
            return;
        }

        try {
            const logFileData = await downloadJobLogs(context.octokit, repositoryOwner, repositoryName, jobId, host);
            try {
                const fileName = createFileName(context.payload.workflow_job);
                const prefix = getPrefix(veracodeOrgUUId);
                const s3KeyLogFile = prefix + '/' + fileName;
                await uploadFileToS3(bucketName, logFileData, s3KeyLogFile, host);
                logger.info(`File uploaded successfully. Workflow job Id: ${jobId} |  S3 key: ${s3KeyLogFile} for the analytics_host: ${host}`);
                await produceSqsWorkflowJobLogMessage(context.payload, s3KeyLogFile, veracodeOrgUUId, host);
            } catch (error) {
                logger.error(`Failed to uploading file | Error: ${error} for the analytics_host: ${host}`);
            }
        } catch (error) {
            logger.warn(`Could not fetch workflow artifact data for workflow job Id: ${jobId} for ${repositoryOwner}/${repositoryName} | Error: ${error} for the analytics_host: ${host}`);
        }
    } catch (error) {
        logger.error(`Unexpected error occurred while processing a completed workflow job. Workflow job Id: ${jobId} | Check run URL:  ${context.payload.workflow_job.html_url} | Error: ${error} for the analytics_host: ${host}`);
    }
}

async function downloadJobLogs(octokit, repositoryOwner, repositoryName, jobId, host) {
    const operation = retry.operation({
        retries: 3,
        factor: 2,
        minTimeout: 1000,
        maxTimeout: 60000,
        randomize: true
    });

    return new Promise((resolve, reject) => {
        operation.attempt(async () => {
            try {
                const response = await downloadJobLogsForWorkflowRun(octokit, repositoryOwner, repositoryName, jobId);
                if (response.status === 200) {
                    resolve(response.data.toString());
                } else {
                    reject(new Error(`Failed to download job logs for job ID ${jobId}: ${response.status} for the analytics_host: ${host}`));
                }
            } catch (error) {
                if (operation.retry(new Error())) {
                    logger.error(`Error fetching job logs. Retrying... | Error: ${error} for the analytics_host: ${host}`);
                } else {
                    reject(new Error(`Failed to fetch job logs after multiple retries | Error: ${error} for the analytics_host: ${host}`));
                }
            }
        });
    });
}

const produceSqsWorkflowJobLogMessage = async (payload, s3KeyLogFile, veracodeOrgUUId, host) => {
    const sqsMessage = createBuildWorkflowJobLogMessage(payload.workflow_job, payload.repository, payload.installation, payload.organization, s3KeyLogFile, veracodeOrgUUId);
    try {
        const response = await sendMessageToSqs(queueName,JSON.stringify(sqsMessage));
        logger.info(`Message sent to SQS. Workflow job Id: ${payload.workflow_job.id} | SQS MessageId: ${response.MessageId} for the analytics_host: ${host}`);
    } catch (error) {
        logger.error(`Failed to send message to SQS | Error: ${error} for the analytics_host: ${host}`);
    }

}
const createFileName = (wfJob) => {
    const timestamp = new Date().toISOString();
    const scmType = ScmEnum.GitHub.toLowerCase();
    return `build-log-${scmType}-${wfJob.id}-${timestamp}.txt`;
}

const getPrefix = (veracodeOrgUUId) => {
    const scmType = ScmEnum.GitHub.toLowerCase();
    return `org-${veracodeOrgUUId}/vrm-log-${scmType}-store`;
}

module.exports = {
    completedJob
};