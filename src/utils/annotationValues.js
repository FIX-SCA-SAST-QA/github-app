
const appConfig = require('../app-config')
const { getLineNumber } = require('./util');

async function annotationObj(octokit, owner, default_branch, host) {
  try {
  const line_number = await getLineNumber(octokit, owner, host);
  return {
    title: "Invalid Veracode Policy Name",
    conclusion: "failure",
    status: "completed",
    message: "Please check the policy name provided in the workflow file.",
    annotation_level: "failure",
    summary: `Please review and ensure the accuracy of the Policy Name specified in your ${appConfig().veracodeConfigFile} file.`,
    start_line: line_number,
    end_line: line_number,
    github_host: appConfig().github_host,
    veracode_config_file: appConfig().veracodeConfigFile,
    workflow_reponame: appConfig().defaultOrganisationRepositoryName,
    path: `${ appConfig().github_host }/${owner}/${ appConfig().defaultOrganisationRepositoryName }/blob/${ default_branch }/${ appConfig().veracodeConfigFile }`
   }
 }
catch(error) {
  logger.error(`Error occurred while creating annotation object: ${error} for the analytics_host: ${host}`);
  return null;
}
}

module.exports = annotationObj;
