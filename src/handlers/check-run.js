const logger = require('../utils/logging');
const { createScanMessage } = require('../utils/kafkaMessages');
const { publishMessagesToKafka } = require('../services/kafkaProducer');
const InvalidScanTypeError = require('../errors/InvalidScanTypeError');
const {iac_scan_name, sca_scan_name, static_policy_scan_name} = require("../constant");

async function checkRun(payload) {

    const checkRunName = payload.check_run.name;
    const repoFullName = payload.repository.full_name;
    const appId = payload.check_run.check_suite.app.id;
    const defaultBranch = payload.repository.default_branch;
    const headBranch = payload.check_run.check_suite.head_branch;

    if (shouldProcessCheckRun(appId, headBranch, defaultBranch, checkRunName)) {
        try {
            logger.info(`Started processing check run completed event. Repo: ${repoFullName} | Check run name: ${checkRunName}`);
            await produceKafkaCheckRunMessage(payload);
            logger.info(`Completed processing check_run. Repo: ${repoFullName} | Check run name: ${checkRunName}`);
        } catch (error) {
            if (error instanceof InvalidScanTypeError)
                logger.info(`Unexpected scan type. Scan type: ${checkRunName} | Check run URL: ${payload.check_run.html_url}`);
            else
                logger.error(`Unexpected error occurred while processing a completed check run. Scan: ${checkRunName} | Check run URL:  ${payload.check_run.html_url} | Error: ${error}`);
        }
    }
}

const shouldProcessCheckRun = (appId, headBranch, defaultBranch, checkRunName) => {
    const allowedScanTypes = [iac_scan_name, sca_scan_name, static_policy_scan_name];
    return appId === Number(process.env.APP_ID) &&
        headBranch === defaultBranch &&
        allowedScanTypes.includes(checkRunName.toLowerCase().trim());
}

const produceKafkaCheckRunMessage = async (payload) => {
    const scanMessage = createScanMessage(payload.check_run, payload.repository, payload.installation, payload.organization);
    await publishMessagesToKafka(scanMessage);
}

module.exports = {
    checkRun,
    shouldProcessCheckRun,
    produceKafkaCheckRunMessage,
}
