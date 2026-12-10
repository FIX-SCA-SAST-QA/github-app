const artifact_folder = process.env.ARTIFACT_FOLDER ?? '/tmp/veracode';
const pr_actions_to_trigger_analysis_branch = ['opened', 'edited', 'reopened', 'synchronize'];
const iac_scan_name = "veracode iac/secrets scanning"
const sca_scan_name = "veracode software composition analysis"
const static_policy_scan_name = "veracode static code analysis - policy"
const sensitive_fields = [
  'veracodeApiId',
  'veracodeApiKey',
  'scaToken',
  'accessToken',
  'privateKey'
];
const Region = {
  US: 'US',
  EU: 'EU',
  COM: 'COM'
}
const Operation = {
  ValidateHostName: "ValidateHostName",
  ValidatePAT: "ValidatePAT",
  ValidateTokenScopes: "ValidateTokenScopes",
  ValidateVeracodeCreds: "ValidateVeracodeCreds",
  StoreCredentials: "StoreCredentials",
}
const keep_files = ['.git', 'veracode.yml', 'repo_list.yml'];

const AppStatus = {
  NotInstalled: "Not Installed",
  Installing: "Installing",
  Installed: "Installed",
  Updated: "Updated",
  Failed: "Failed",
  Uninstalled: "Uninstalled",
}

const Status = {
  Active: "Active",
  InActive: "InActive",
  Deleted: "Deleted",
  InProgress: "InProgress"
}

const SecretConstant = {
  veracodeApiKey: "VERACODE_API_KEY",
  veracodeApiId: "VERACODE_API_ID",
  scaAgentToken: "VERACODE_AGENT_TOKEN",
  scaAgenUrl: "VERACODE_SRCCLR_URL"
}

const ScmProvider = {
  githubCloud: "githubCloud",
  githubGhes: "githubGhes"
}

const LinkStatus = {
  Linked: "Linked",
  NotLinked: "NotLinked",
  Failed: "Failed"
}

module.exports = {
  artifact_folder,
  pr_actions_to_trigger_analysis_branch,
  iac_scan_name,
  sca_scan_name,
  static_policy_scan_name,
  sensitive_fields,
  Region,
  Operation,
  keep_files,
  AppStatus,
  Status,
  LinkStatus,
  SecretConstant,
  ScmProvider,
  monthNames: ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 
               'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
}

