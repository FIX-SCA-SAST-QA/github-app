const { updateChecksForCompletedSastScan } = require('./check-services/update-checks-with-artifact');
const logger = require('../utils/logging');

async function updateChecksForCompletedIACScan (run, context, artifacts, host) {
  const workflow_repo_owner = context.payload.repository.owner.login;
  const workflow_repo_name = context.payload.repository.name;
  logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] updateChecksForCompletedIACScan called - check_run_id: ${run.check_run_id}, total artifacts: ${artifacts.artifacts?.length || 0}`);

  let scaScanConfig = {
      artifactName: 'Veracode Container IaC Secrets Scanning Results',
      findingFileName: null,
      resultsUrlFileName: 'results.txt',
      title: 'Veracode IaC Secrets Scanning',
      getAnnotations: function(json) {
        return [];
      }
  }

  try {
    await updateChecksForCompletedSastScan(run, context, scaScanConfig, artifacts, host);
    logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] updateChecksForCompletedIACScan completed successfully`);
  } catch (error) {
    logger.error(`[${workflow_repo_owner}/${workflow_repo_name}] updateChecksForCompletedIACScan failed: ${error.message}`, error);
    throw error;
  }
}

module.exports = {
  updateChecksForCompletedIACScan,
}