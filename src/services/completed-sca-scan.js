const { updateChecksForCompletedSastScan } = require('../services/check-services/update-checks-with-artifact');
const logger = require('../utils/logging');

async function updateChecksForCompletedSCAScan (run, context, artifacts, host) {
  const workflow_repo_owner = context.payload.repository.owner.login;
  const workflow_repo_name = context.payload.repository.name;
  logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] updateChecksForCompletedSCAScan called - check_run_id: ${run.check_run_id}, total artifacts: ${artifacts.artifacts?.length || 0}`);

  const scaScanConfig = {
      artifactName: 'Veracode Agent Based SCA Results',
      findingFileName: null,
      resultsUrlFileName: 'scaResults.txt',
      title: 'Veracode Software Composition Analysis',
      getAnnotations: function(json) {
        return [];
      }
  }

  try {
    await updateChecksForCompletedSastScan(run, context, scaScanConfig, artifacts, host);
    logger.info(`[${workflow_repo_owner}/${workflow_repo_name}] updateChecksForCompletedSCAScan completed successfully`);
  } catch (error) {
    logger.error(`[${workflow_repo_owner}/${workflow_repo_name}] updateChecksForCompletedSCAScan failed: ${error.message}`, error);
    throw error;
  }
}

module.exports = {
  updateChecksForCompletedSCAScan,
}