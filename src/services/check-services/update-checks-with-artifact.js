const fs = require("fs-extra");
const AdmZip = require("adm-zip");
const { artifact_folder } = require('../../constant');
const { updateChecks } = require('./checks');
const logger = require('../../utils/logging');
const { updateCheck, downloadArtifact } = require('../github-client');
const { readVeracodeConfigFile, iacPolicyPassed } = require("../../utils/util");
const appConfig = require("../../app-config");

async function updateChecksForCompletedSastScan(run, context, scanConfig, artifacts, host) {
    const workflow_repo_owner = context.payload.repository.owner.login;
    const workflow_repo_name = context.payload.repository.name;
    logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] Processing artifacts for ${run.check_run_type}, scanConfig: ${scanConfig.title}`);
    try {
        let annotations = [];
        let resultsUrl = '';
        for (const artifact of artifacts.artifacts) {
            if (artifact.name !== scanConfig.artifactName) {
                logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] Skipping artifact: ${artifact.name}, looking for: ${scanConfig.artifactName}`);
                continue;
            }
            logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] Found matching artifact: ${artifact.name}, artifact_id: ${artifact.id}`);

            const timestamp = new Date().toISOString();
            const artifactName = `${workflow_repo_owner}-${run.repository_name}-${timestamp}`;
            const artifactFilename = `${artifact_folder}/${artifactName}.zip`;
            const destination = `${artifact_folder}/${artifactName}`;

            if (!fs.existsSync(destination)) {
                fs.mkdirSync(destination, { recursive: true });
            }

            try {
                logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] Downloading artifact ${artifact.name}`);
                const artifactData = await downloadArtifact(context.octokit, workflow_repo_owner, workflow_repo_name, artifact.id, 'zip');
                logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] Artifact downloaded, size: ${artifactData.data?.length || 0} bytes`);

                fs.writeFileSync(artifactFilename, Buffer.from(artifactData.data));
                logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] Artifact file written to ${artifactFilename}`);

                const zip = new AdmZip(artifactFilename);
                zip.extractAllTo(`${destination}`, /*overwrite*/true);
                logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] Artifact extracted to ${destination}`);
            } catch (extractError) {
                logger.error(`[${workflow_repo_owner}/${workflow_repo_name}] Error downloading/extracting artifact: ${extractError.message}`, extractError);
                throw extractError;
            }

            if (scanConfig.resultsUrlFileName !== null) {
                try {
                    resultsUrl = fs.readFileSync(`${destination}/${scanConfig.resultsUrlFileName}`, 'utf8');
                    if (resultsUrl?.length > 65000) {
                        let lines = resultsUrl.split('\n');
                        let summeryResult = `The result data exceeds GitHub's character display limit in this section.Please click the "View more details" link below to find the results.\n\n\n\n`
                        if(scanConfig.title === "Veracode Software Composition Analysis") {
                            summeryResult = `The result data exceeds GitHub's character display limit in this section. Please use the link below to view the complete results.\n\n\n\n`
                        }
                        resultsUrl = summeryResult + (lines.filter((line, index) => index > (lines.length - 4))).join('\n');
                    }
                } catch (err) {
                    logger.error(`Error while reading ${scanConfig.resultsUrlFileName} in the destination for the analytics_host: ${host}`, err)
                }
            }
            if (scanConfig.findingFileName !== null) {
                try {
                    const data = fs.readFileSync(`${destination}/${scanConfig.findingFileName}`)
                    const json = JSON.parse(data);
                    annotations = scanConfig.getAnnotations(json);
                }
                catch (err) {
                    logger.error(`Error while reading ${scanConfig.findingFileName} in the destination for the analytics_host: ${host}`, err)
                }
            }
            fs.rm(destination, { recursive: true });
            fs.rm(artifactFilename);
        }

        logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] Reading veracode config file for ${run.check_run_type}`);
        const data = await readVeracodeConfigFile(context.octokit, context, workflow_repo_owner, workflow_repo_name, appConfig().defaultOrganisationRepositoryName, host);
        logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] Veracode config file read successfully`);

        let break_build_on_error;
        let error_message;
        if (run.check_run_type === 'veracode-sast-policy-scan' || run.check_run_type === 'veracode-sast-pipeline-scan' || run.check_run_type == 'veracode-local-compilation-pipeline-scan') {
            break_build_on_error = data.veracode_static_scan.break_build_on_error;
            error_message = data.veracode_static_scan.error_message
            logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] SAST scan config - break_build_on_error: ${break_build_on_error}`);
        }
        else if (run.check_run_type === 'veracode-sca-scan') {
            break_build_on_error = data.veracode_sca_scan.break_build_on_error;
            error_message = data.veracode_sca_scan.error_message
            logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] SCA scan config - break_build_on_error: ${break_build_on_error}`);
        }
        else if (run.check_run_type === 'veracode-iac-secrets-scan') {
            const iacPassed = iacPolicyPassed(resultsUrl);
            logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] IAC scan - iacPolicyPassed: ${iacPassed}`);
            if (iacPassed) {
                break_build_on_error = data.veracode_iac_secrets_scan.break_build_on_error;
                error_message = data.veracode_iac_secrets_scan.error_message
                logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] IAC scan config - break_build_on_error: ${break_build_on_error}`);
            } else {
                logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] IAC policy did not pass, skipping break_build_on_error logic`);
            }
        }

        let conclusion = context.payload.workflow_run?.conclusion;
        logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] Conclusion: ${conclusion}, Annotations count: ${annotations.length}, break_build_on_error: ${break_build_on_error}`);

        if (conclusion == 'success' && annotations.length === 0) {
            logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] Success with no annotations - updating check with success conclusion`);
            await updateChecks(run, context, {
                annotations: [],
                title: scanConfig.title,
                summary: `<pre>${resultsUrl}</pre>`
            }, conclusion, host)
            return;
        }
        if (break_build_on_error == false) {
            logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] break_build_on_error is false - changing conclusion to success`);
            conclusion = 'success';
        }
        if (break_build_on_error == true) {
            logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] break_build_on_error is true - appending error message`);
            resultsUrl = resultsUrl + error_message;
        }
        if (annotations.length === 0) {
            logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] No annotations found - updating check with conclusion: ${conclusion}`);
            await updateChecks(run, context, {
                annotations: [],
                title: scanConfig.title,
                summary: `<pre>${resultsUrl}</pre>`
            }, conclusion, host)
            return;
        }

        const maxNumberOfAnnotations = 50;
        logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] Processing ${annotations.length} annotations in batches of ${maxNumberOfAnnotations}`);

        for (let index = 0; index < annotations.length / maxNumberOfAnnotations; index++) {
            const annotationBatch = annotations.slice(
                index * maxNumberOfAnnotations,
                (index + 1) * maxNumberOfAnnotations
            );
            if (annotationBatch !== []) {
                logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] Updating batch ${index + 1} with ${annotationBatch.length} annotations, conclusion: ${conclusion}`);
                const output = {
                    annotations: annotationBatch,
                    title: scanConfig.title,
                    summary: resultsUrl === '' ?
                        'Here\'s the summary of the check result.' :
                        `Here\'s the summary of the check result, the full report can be found [here](${resultsUrl}).`
                }
                await updateCheck(context.octokit, workflow_repo_owner, run.repository_name, run.check_run_id, context.payload.workflow_run?.status, conclusion, output);
            }
        }
        logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] Completed updating check run ${run.check_run_id}`);
    } catch (error) {
        logger.error(`Error while processing artifact to update the checks on ${workflow_repo_owner}/${run.repository_name} analytics_repo: ${run.repository_name} for the analytics_host: ${host}`, error);
    }
}

module.exports = {
    updateChecksForCompletedSastScan,
}