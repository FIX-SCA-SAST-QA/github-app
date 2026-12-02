const appConfig = require("../app-config");
const { ScmEnum, VeracodeScanEnum, ScanConclusionEnum, ScanStatusEnum } = require("@repo-tools/repo-tools-ci-kafka");
const InvalidScanTypeError = require('../errors/InvalidScanTypeError');
const InvalidScanConclusionError = require('../errors/InvalidScanConclusionError');
const InvalidScanStatusError = require('../errors/InvalidScanStatusError');
const {sca_scan_name, static_policy_scan_name, iac_scan_name} = require("../constant");

/**
 * Creates a Kafka message from the given `ScmEvent`.
 * @param {*} scmEvent the `ScmEvent` to use for the message's `value` property
 * @returns a Kafka message
 */
const createKafkaMessage = (scmEvent) => {
  return {
    // We need to make sure any installation delete events are processed last, so we use scmAppInstallId
    // for our message key (this makes sure all messages for an installation will be processed in order.)
    key: scmEvent.scmApplication.scmAppInstallId,
    value: JSON.stringify(scmEvent),
  };
}

/**
 * Creates a Kafka message for a scan event from the given GitHub webhook data.
 * @param {*} checkRun checkRun data from a GitHub webhook event
 * @param {*} repoData the repo data from a GitHub webhook event
 * @param {*} installationData the installation data from a GitHub webhook event
 * @param {*} orgData the organization data from a GitHub webhook event
 * @returns a Kafka message for a scan event
 */
const createScanMessage = (checkRun, repoData, installationData, orgData) => {
  const scmEvents = [];
  const checkRunEvent = createScanEvent(checkRun, repoData, installationData, orgData);
  const kafkaScanEvent = createKafkaMessage(checkRunEvent)
  scmEvents.push(kafkaScanEvent);
  return scmEvents;
};

/**
 * Creates an `ScmEvent` for a scan event from the given GitHub webhook data.
 * @param {*} checkRun checkRun data from a GitHub webhook event
 * @param {*} repoData the repo data from a GitHub webhook event
 * @param {*} installationData the installation data from a GitHub webhook event
 * @param {*} orgData the org data from a GitHub webhook event
 * @returns a Kafka ScmEvent with the `scan` property defined
 */
const createScanEvent = (checkRun, repoData, installationData, orgData) => {
  const scmApplication = createScmApplication(installationData, orgData);
  const repo = createRepo(repoData, false, getScanResultsUrl(checkRun.output));
  const scan = createScan(checkRun);

  return { scmApplication, repo, scan };
};

/**
 * Creates Kafka messages for installation events from the given GitHub webhook data.
 * @param {*} installationData the installation data from a GitHub webhook event
 * @param {*} repoDatas array of repo datas from a GitHub webhook event
 * @param {*} shouldDelete a flag indicating if the repos are being removed or added
 * @returns array of Kafka messages for installation events
 */
const createInstallationMessages = (installationData, repoDatas, shouldDelete) => {
  const scmEvents = [];

  scmEvents.push(
    ...repoDatas
      .filter(repoData => repoData.name.toLowerCase() !== appConfig().defaultOrganisationRepositoryName.toLowerCase())
      .map(repoData => createInstallationMessage(installationData, repoData, shouldDelete))
  );

  return scmEvents;
}

/**
 * Creates a Kafka message for an installation event from the given GitHub webhook data.
 * @param {*} installationData the installation data from a GitHub webhook event
 * @param {*} repoData the repo data from a GitHub webhook event
 * @param {*} shouldDelete a flag indicating if the repo is being removed or added
 * @returns a Kafka message for an installation event
 */
const createInstallationMessage = (installationData, repoData, shouldDelete) => {
  const installationEvent = createInstallationEvent(installationData, repoData, shouldDelete);
  return createKafkaMessage(installationEvent);
};

/**
 * Creates a Kafka message for an installation deleted event from the given GitHub webhook data.
 * @param {*} installationData the installation data from a GitHub webhook event
 * @returns a Kafka message for an installation deleted event
 */
const createRemoveInstallationMessage = (installationData) => {
  const installationEvent = createRemoveInstallationEvent(installationData);
  return createKafkaMessage(installationEvent);
}

/**
 * Creates an `ScmEvent` for an installation event from the given GitHub webhook data.
 * @param {*} installationData the installation data from a GitHub webhook event
 * @param {*} repoData the repo data from a GitHub webhook event
 * @param {*} shouldDelete a flag indicating if the repo is being removed or added
 * @returns a Kafka ScmEvent with an undefined `scan` property
 */
const createInstallationEvent = (installationData, repoData, shouldDelete) => {
  const scmApplication = createScmApplication(installationData, installationData.account);
  const repo = createRepo(repoData, shouldDelete);

  return { scmApplication, repo };
};

/**
 * Creates an `ScmEvent` for an installation deleted event from the given GitHub webhook data.
 * @param {*} installationData the installation data from a GitHub webhook event
 * @returns a Kafka ScmEvent with an undefined `repos` and `scan` properties
 */
const createRemoveInstallationEvent = (installationData) => {
  const scmApplication = createScmApplication(installationData, installationData.account, true);
  return { scmApplication };
}

/**
 * Creates an `ScmApplication` from the given GitHub webhook data.
 * @param {*} installationData the installation data from a GitHub webhook event
 * @param {*} orgData the organization data from a GitHub webhook event
 * @param {*} shouldDelete flag indicating if the SCM application should be deleted (defaults to false)
 * @returns an `ScmApplication`
 */
const createScmApplication = (installationData, orgData, shouldDelete = false) => {
  return {
    scm: ScmEnum.GitHub,
    scmAppInstallId: String(installationData.id),
    scmOrgId: String(orgData.id),
    scmOrgName: orgData.login,
    shouldDelete,
  };
};

/**
 * Creates a `Repo` from the given GitHub webhook data.
 * @param {*} repoData the repo data from a GitHub webhook event
 * @param {*} shouldDelete a flag indicating if the repo is being removed or added
 * @param {*} resultsUrl a url to the policy scan results on the Veracode platform, or undefined
 * @returns a `Repo`
 */
const createRepo = (repoData, shouldDelete, resultsUrl) => {
  return {
    name: repoData.full_name,
    scmRepoId: String(repoData.id),
    scmUrl: repoData.html_url !== undefined ? repoData.html_url : appConfig().github_host + "/" + repoData.full_name,
    defaultBranch: repoData.default_branch,
    shouldDelete,
    resultsUrl,
  };
};

/**
 * Creates a `Scan` from the given GitHub webhook data.
 * @param {*} checkRun the scan data from a GitHub webhook event.
 * @returns a `Scan`
 */
const createScan = (checkRun) => {
  return {
    scmScanId: String(checkRun.id),
    scmGroupId: String(checkRun.check_suite.id),
    branch: checkRun.check_suite.head_branch,
    conclusion: getScanConclusion(checkRun.conclusion),
    scanType: getScanType(checkRun.name),
    scmCreatedAt: checkRun.started_at,
    scmScanUrl: checkRun.html_url,
    scmUpdatedAt: checkRun.completed_at,
    sha: checkRun.check_suite.head_sha,
    groupScanDate: checkRun.check_suite.created_at,
    status: getScanStatus(checkRun.status),
  };
}

const getScanType = (checkRunName) => {
  switch (checkRunName.toLowerCase().trim()) {
      case iac_scan_name:
      return VeracodeScanEnum.Iac;
      case static_policy_scan_name:
      return VeracodeScanEnum.Static;
      case sca_scan_name:
      return VeracodeScanEnum.Sca;
    default:
      throw new InvalidScanTypeError("Unexpected scan type");
  }
}

const getScanConclusion = (conclusion) => {
  let scanConclusion = null;

  switch (conclusion.toLowerCase()) {
    case "success":
      scanConclusion = ScanConclusionEnum.Passed;
      break;
    case "failure":
      scanConclusion = ScanConclusionEnum.Failed;
      break;
    default:
      throw new InvalidScanConclusionError(`Unexpected scan conclusion - "${conclusion}"`);
  }

  return scanConclusion;
}

const getScanStatus = (status) => {
  let scanStatus = null;

  switch (status.toLowerCase()) {
    case "completed":
      scanStatus = ScanStatusEnum.Completed;
      break;
    default:
      throw new InvalidScanStatusError(`Unexpected scan status - "${status}"`);
  }

  return scanStatus;
}

/**
 * Extracts the url of the policy scan results on the Veracode platform from the check_run workflow
 * output summary field. Example of field value:
 *
 * "Here's the summary of the check result, the full report can be found [here]
 * (https://analysiscenter.veracode.com/auth/index.jsp#ViewReportsResultSummary:12345:6789012:34567890)."
 *
 * @param {*} checkRunOutput the check run output scan data from a GitHub webhook event
 * @returns a `url` or empty string
 */
const getScanResultsUrl = (checkRunOutput) => {
  let resultsUrl;
  if (checkRunOutput?.summary?.includes("ViewReportsResultSummary")) {
    const resultsUrlPattern = /https:\/\/(analysiscenter|dev|stage)\.(veracode)\.(io|com|eu)\/?[^\s]*:\d+:\d+:\d+/;
    const resultsUrlMatch = checkRunOutput.summary.match(resultsUrlPattern);
    resultsUrl = resultsUrlMatch?.[0] ?? undefined;
  }
  return resultsUrl;
}

module.exports = {
  createInstallationMessages,
  createRemoveInstallationMessage,
  createScanMessage,
  getScanConclusion,
  getScanStatus,
  getScanType,
  getScanResultsUrl,
};
