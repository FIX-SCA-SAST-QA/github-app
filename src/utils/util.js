const fs = require('fs');
const { randomUUID } = require("crypto");
const fsPromise = fs.promises;
const jwt = require('jsonwebtoken');
const yaml = require('js-yaml');
const logger = require("../utils/logging")
const appConfig = require('../app-config');
const { merge } = require('lodash');
const crypto = require('crypto');
const sjcl = require('sjcl');
const { getContent, getRepoDetails, enableIssueTab, getBranch, getChecks, listLanguages } = require('../services/github-client');
const sodium = require('libsodium-wrappers');
const probotConfigCache = require("./probotConfigCache");
const { sensitive_fields, Region, keep_files, AppStatus} = require("../constant");
const fsExtra = require('fs-extra');
const path = require('path');
const { simpleGit } = require('simple-git');
const dns = require("dns").promises;
const net = require("net");
const { shouldRunScanTypeForUserCommandFixForSca, shouldProcessFixForSCAComment } = require('./fix-for-sca-util');
const { TriggerBy, ScanType, ScanExecutionStatus } = require('../entities/scanAudit.entity');
const {HttpStatusCode} = require("axios");

async function getPrimaryLanguage(octokit, login, repoName, language, host) {
    if (language == null) {
        try {
            const response = await listLanguages(octokit, login, repoName);
            if (response && response.status == 200) {
                logger.info(`Context language is null for the analytics_host: ${host} for analytics_repo: ${repoName} ${login}/${repoName}: `, response.data);
                return Object.keys(response.data)[0];
            }
        } catch (error) {
            logger.warn(`Error while reading the primary language for the analytics_host: ${host} from analytics_repo: ${repoName} ${login}/${repoName}: `, error);
        }
    }
    return language;
}

async function getVeracodeConfigFromRepo(octokit, owner, repository, host) {
    let veracodeConfig;
    try {
        logger.info(`Getting veracode config for owner ${owner} analytics_repo: ${repository} for the analytics_host: ${host}`);
        veracodeConfig = await getContent(octokit, owner, repository, appConfig().veracodeConfigFile);
    } catch (error) {
        logger.info(`Error while reading the config from ${owner}/${repository} analytics_repo: ${repository} for the analytics_host: ${host}, Error - ${error}`);
        return null;
    }
    return veracodeConfig;
}

function shouldRunForRepository(repositoryName, include, exclude, host) {
    try {
        const includeList = Array.isArray(include) ? include : (include === '*' ? ['*'] : (include ?? ['*']));
        const excludeList = Array.isArray(exclude) ? exclude : (exclude === '*' ? [] : (exclude ?? []));

        const toRegex = (pattern) => new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');

        const isIncludeMatch = includeList.some((pattern) => toRegex(pattern).test(repositoryName));

        if (isIncludeMatch) {
            const hasWildcard = includeList.includes('*');

            if (hasWildcard) {
                const isExcludeMatch = excludeList.some((pattern) => toRegex(pattern).test(repositoryName));
                return !isExcludeMatch;
            }
            return true;
        }
        return false;
    } catch (error) {
        logger.error(`Error validating repository analytics_repo: ${repositoryName} ${error.message} for the analytics_host: ${host}`);
        return false;
    }
}

async function shouldExecuteSandboxAndPolicyScan(veracodeScanConfig, defaultBranch, targetBranch, scanType, eventName, octokit, orgName, repoName, triggerBy) {
    if (scanType.includes('static') && eventName == 'pull_request' && veracodeScanConfig.analysis_on_platform) {
        if (veracodeScanConfig.analysis_branch === 'default_branch') {
            return defaultBranch === targetBranch;
        } else if (veracodeScanConfig.analysis_branch === targetBranch) {
            return true;
        } else if (targetBranch === defaultBranch) {
            let branchExist = await isBranchExist(octokit, orgName, repoName, veracodeScanConfig.analysis_branch)
            return !branchExist;
        }
    }

    if (scanType.includes('static') && veracodeScanConfig.analysis_on_platform && triggerBy === TriggerBy.SCHEDULE) {
        return true;
    }
    return false;
}

function shouldRunScanTypeForIssue(veracodeScanConfig, userComamnd) {
    if (veracodeScanConfig.issues?.trigger === true) {
        for (const command of veracodeScanConfig.issues?.commands)
            if (userComamnd === command) {
                return true;
            }
    }
    // if issue not exist, or issue trigger is not set to true, or none of the attributes match, return false
    return false;
}

function getCommandDetails(issueDetails) {
    const regex = /\[branch:([^\]]+)\]/;
    const outputArray = issueDetails.split(regex).filter(Boolean);
    const command = outputArray[0].trim();
    const branch = (outputArray[1] ? outputArray[1].trim() : outputArray[1]) ?? 'default_branch';
    return { command, branch }
}

async function prepareDispatchEventObject(veracodeScanConfig, context, scanType, host) {
    let veracodeScans = [];
    if (await shouldProcessFixForSCAComment(veracodeScanConfig, context, scanType)) {
        veracodeScans = await shouldRunScanTypeForUserCommandFixForSca(context, host);
    } else {
        veracodeScans = shouldRunScanTypeForUserCommand(veracodeScanConfig, context);
    }
    const octokit = context.octokit;
    const owner = context?.payload?.repository?.owner?.login;
    const originalRepo = context?.payload?.repository?.name;

    for await (const veracodeScan of  veracodeScans) {
        if (veracodeScan.execute) {
            veracodeScan.scanType = scanType;
            const defaultBranch = await getDefaultBranch(octokit, owner, originalRepo);
            if (veracodeScan.branch == 'default_branch' || veracodeScan.branch == defaultBranch ) {
                const sha = await getShaByBranch(context, defaultBranch);
                veracodeScan.branch = defaultBranch
                veracodeScan.sha = sha;
                veracodeScan.isDefaultBranch = true;
            }
            else {
                let sha = await getShaByBranch(context, veracodeScan.branch);
                //in case of veracode_static_scan, if branch is invalid then we have to consider the default branch
                if('veracode_static_scan' === scanType && !sha) {
                    const branch = await getDefaultBranch(octokit, owner, originalRepo);
                    sha = await getShaByBranch(context, branch);
                    veracodeScan.branch = branch
                    veracodeScan.isDefaultBranch = true;
                } else if(!sha) {
                    veracodeScan.execute = false;
                }
                veracodeScan.sha = sha;
            }
        }
    }
    return veracodeScans;
}

function shouldRunScanTypeForUserCommand(veracodeScanConfig, context) {
    let veracodeScans = [];
    let userCommands = [];
    if (context.name == 'issues') {
        userCommands = userCommands.concat(context.payload.issue.title.split(','));
        if (context.payload.issue?.body !== undefined && context.payload.issue?.body !== null) {
            userCommands = userCommands.concat(context.payload.issue.body.split(','));
        }
    } else if (context.name == 'issue_comment') {
        if (context.payload.comment?.body !== undefined && context.payload.comment?.body !== null) {
            userCommands = context.payload.comment.body.split(',');
        }
    }
    const uniqueCommands = getUniqueCommands(userCommands);
    uniqueCommands.map((userComamnd) => {
        let commandDetails = getCommandDetails(userComamnd);
        if (shouldRunScanTypeForIssue(veracodeScanConfig, commandDetails.command)) {
            let scanDetails = {
                scanType: '',
                branch: 'default_branch',
                sha: '',
                execute: false,
                isDefaultBranch: false
            }
            scanDetails.scanType = commandDetails.command;
            scanDetails.branch = commandDetails.branch;
            scanDetails.execute = true;
            veracodeScans.push(scanDetails)
        }
    });
    return veracodeScans;
}

function getUniqueCommands(commands) {
    let uniqueCommands = [];
    commands.forEach(command => {
        const trimmedCommand = command.trim();
        if (!uniqueCommands.includes(trimmedCommand)) {
            uniqueCommands.push(trimmedCommand);
        }
    });
    return uniqueCommands;
}

async function getDefaultBranch(octokit, owner, repoName) {
    try {
        // Assuming getRepoDetails is an asynchronous function that returns a Promise
        let repository = await getRepoDetails(octokit, owner, repoName);
        // check for 200 status
        return repository.data.default_branch;
    } catch (error) {
        // Catch and log any errors that occur during the operation
        logger.error(`Error while getting default branch for ${owner}/${repoName}:`, error);
    }
}

function shouldRunScanType(eventName, branch, defaultBranch, veracodeScanConfig, action, targetBranch) {
    // replace the default_branch keyword with the actual default branch name from the config yml
    for (const eventTrigger of ['push', 'pull_request']) {
        for (const attribute of ['branches_to_run', 'branches_to_exclude', 'target_branch']) {
            const attributeValue = veracodeScanConfig?.[eventTrigger]?.[attribute];
            if (Array.isArray(attributeValue))
                for (let i = 0; i < attributeValue.length; i++)
                    if (attributeValue[i] === 'default_branch')
                        attributeValue[i] = defaultBranch;
        }
    }
    if (eventName === 'push' && veracodeScanConfig?.push?.trigger) {
        return shouldRunForBranch(branch, veracodeScanConfig.push);
    }
    if (eventName === 'pull_request' && veracodeScanConfig?.pull_request?.trigger && veracodeScanConfig?.pull_request?.action?.includes(action)) {
        return shouldRunForTargetBranch(targetBranch, veracodeScanConfig?.pull_request?.target_branch);
    }
    return false;
}

/**  Ask user to only specify either branches_to_run or branches_to_exclude
 * Entering both will only execute branches_to_run
 * Leaving them both blank means this will never run */
function shouldRunForBranch(branch, veracodeScanType) {
    let runForBranch = false;
    if (veracodeScanType.branches_to_run !== null) {
        runForBranch = false;
        for (const branchToRun of veracodeScanType.branches_to_run) {
            const regex = new RegExp('^' + branchToRun.replace(/\*/g, '.*') + '$');
            if (regex.test(branch)) {
                runForBranch = true;
                break;
            }
        }
    }
    else if (veracodeScanType.branches_to_exclude !== null) {
        runForBranch = true;
        for (const branchToExclude of veracodeScanType.branches_to_exclude) {
            const regex = new RegExp('^' + branchToExclude.replace(/\*/g, '.*') + '$');
            if (regex.test(branch)) {
                runForBranch = false;
                break;
            }
        }
    }
    return runForBranch;
}

function shouldRunForTargetBranch(targetBranch, pullRequestTargetBranches) {
    let shouldRunForTargetBranch = false;
    if (pullRequestTargetBranches !== null) {
        shouldRunForTargetBranch = false;
        for (const branchToRun of pullRequestTargetBranches) {
            const regex = new RegExp('^' + branchToRun.replace(/\*/g, '.*') + '$');
            if (regex.test(targetBranch)) {
                shouldRunForTargetBranch = true;
                break;
            }
        }
    }
    return shouldRunForTargetBranch;
}


// ----
async function getAutoBuildEvent(context, host) {
    const primaryLanguage = context.payload.repository.language;
    const owner = context.payload.repository.owner.login;
    const originalRepo = context.payload.repository.name;
    const octokit = context.octokit;

    let foundByPrimary = false;
    let autoBuildEvent;

    try {
        autoBuildEvent = await getAutoBuildEventByLanguage(
            [primaryLanguage],
            octokit,
            owner,
            originalRepo,
            host
        );
        foundByPrimary = true;
    } catch (error) {
        logger.warn(`Language and Framework not Enabled for the analytics_host: ${host} host for Auto Compilation: `, error);
    }

    if (!foundByPrimary) {
        try {
            const languages = await octokit.request(`GET /repos/${owner}/${originalRepo}/languages`);
            let sortedLanguages = [];
            for (const [key, value] of Object.entries(languages.data)) {
                sortedLanguages.push(key);
            }
            autoBuildEvent = await getAutoBuildEventByLanguage(
                sortedLanguages,
                octokit,
                owner,
                originalRepo,
                host
            );
        } catch (error) {
            return await getAutoBuildEventByLanguage(
                ['default'],
                octokit,
                owner,
                originalRepo,
                host
            );
        }
    }

    return autoBuildEvent;
}

async function getAutoBuildEventByLanguage(languages, octokit, owner, originalRepo, host) {
    const buildInstructionPath = 'src/utils/build-instructions.json';
    const buildInstructions = JSON.parse(await fsPromise.readFile(buildInstructionPath));
    for (let idx in languages) {
        if (languages[idx] in buildInstructions)
            return await getCompilationWorkflowEvent(
                buildInstructions[languages[idx]],
                octokit,
                owner,
                originalRepo
            );
    }
    throw new Error(`Language and Framework not Enabled for Auto Compilation for the analytics_host: ${host}.`);
}

async function getCompilationWorkflowEvent(buildInstructions, octokit, owner, originalRepo) {
    let countOfBuildInstructionsFound = 0;
    let buildInstructionFound;

    for (let item in buildInstructions) {
        const buildInstruction = buildInstructions[item];
        try {
            if (buildInstruction.build_tool !== 'NA')
                await getContent(octokit, owner, originalRepo, buildInstruction.build_tool)
            buildInstructionFound = buildInstruction;
            countOfBuildInstructionsFound++;
        } catch (error) {
            logger.warn(`build tool ${buildInstruction.build_tool} not found in the ${owner}/${originalRepo} repository`)
        }
    }
    if (countOfBuildInstructionsFound !== 1)
        throw new Error(`Found More than one Compilation in the ${owner}/${originalRepo} repository`);
    return buildInstructionFound;
}

async function yamlToJsonConverter(yamlContents) {
    const yamlContent = Buffer.from(yamlContents, 'base64').toString();
    return yaml.load(yamlContent);
}

async function mergeObjects(firstObj, secondObj) {
    return merge(firstObj, secondObj);
}

async function getRepoGroupConfig(octokit, owner, repository, host) {
    try {
        logger.info(`Getting Repos include & exclude list & group config for owner ${owner} analytics_repo: ${repository} for the analytics_host: ${host}`);
        let rawContent = await getContent(octokit, owner, repository, appConfig().repoGroupConfigFile);
        const fileContents = Buffer.from(rawContent.data.content, 'base64').toString();
        const config = yaml.load(fileContents);

        const defaultConfig = {
            include_repos: ['*'],
            exclude_repos: [appConfig().defaultOrganisationRepositoryName]
        };

        if (!config) {
            logger.warn(`Empty or null config loaded for ${owner}/${repository} on ${host}, using defaults`);
            return defaultConfig;
        }

        config.include_repos = Array.isArray(config.include_repos) ? config.include_repos : (config.include_repos === '*' || !config.include_repos ? ['*'] : [config.include_repos]);
        config.exclude_repos = Array.isArray(config.exclude_repos) ? config.exclude_repos : (config.exclude_repos === '*' || !config.exclude_repos ? defaultConfig.exclude_repos : [config.exclude_repos]);

        return config;
    } catch (error) {
        logger.warn(`Error in getting include & exclude list for the repos for the analytics_host: ${host}, ${error.stack || error.message || error}`);
        return {
            include_repos: ['*'],
            exclude_repos: [appConfig().defaultOrganisationRepositoryName]
        };
    }
}

async function getShaByBranch(context, branch) {
    const orgName = context?.payload?.repository?.owner?.login;
    const repoName = context?.payload?.repository?.name;
    try {
        let response  = await getBranch(context.octokit, orgName, repoName, branch);
        if (!response) {
            logger.error(`Error in getting ${branch} in the ${orgName}/${repoName} repository: No response`);
            return false;
        }
        return response.data.commit.sha;
    }
    catch (error) {
        logger.warn(`Error in getting sha for the ${branch} in the ${orgName}/${repoName} repository:`, error);
        return false;
    }
}

async function isBranchExist(octokit, orgName, repoName, branch) {
    try {
        let response  = await getBranch(octokit, orgName, repoName, branch);
        if (!response) {
            return false;
        }
        return true;
    }
    catch (error) {
        logger.warn(`Error in getting sha for the ${branch} in the ${orgName}/${repoName} repository:`, error);
        return false;
    }
}

async function getLineNumber(octokit, owner, host) {
    try {
        const fileContent = await getAppConfigFromRepo(octokit, owner);
        let values = fileContent.split('\n');
        let lineNumber = -1;
        for (let index = 0; index < values.length; index++) {
            let value = values[index].trim();
            if (value.startsWith(appConfig().policy_key)) {
                lineNumber = index + 1;
                break; // exit the loop once the line is found
            }
        }
        return lineNumber;
    } catch (error) {
        logger.error(`Line Number not found in ${appConfig().veracodeConfigFile} for the analytics_host: ${host}`, error);
        return null;
    }
}

async function getAppConfigFromRepo(octokit, owner) {
    try {
        const appConfigFile = await getVeracodeConfigFromRepo(octokit, owner, appConfig().defaultOrganisationRepositoryName);
        const fileContents = Buffer.from(appConfigFile?.data?.content, 'base64').toString('utf-8');
        return fileContents;
    } catch (error) {
        logger.error(`error while getting yaml file`, error);
    }
    return null;
}
async function checkIfIssuesIsEnabled(octokit, orgName, repoName, host) {
    try {
        let { data: repository } = await getRepoDetails(octokit, orgName, repoName)
        if (!repository.has_issues) {
            const response = await enableIssueTab(octokit, orgName, repoName, true)
            if (response?.status != 200) {
                logger.warn(`Could not enable the issue tab for ${orgName}/${repoName} analytics_repo: ${repoName} for the analytics_host: ${host}`)
            }
        }
    } catch (error) {
        logger.warn(`Could not check issue enable status for ${orgName}/${repoName} repository analytics_repo: ${repoName} for the analytics_host: ${host}`, error);
    }
}

async function getChecksStatus(octokit, owner, repo, check_run_id) {
    try{
        const response = await getChecks(octokit, owner, repo, check_run_id);
        if(response.status == 200) {
            return response.data.status;
        }
    } catch(error) {
        logger.error(`Error at getting the check status for ${owner}/${repo} repository`, error);
    }
}

/**
 * Read config from veracode repo
 */
async function readVeracodeConfigFile(octokit, context, owner, originalRepo, default_organization_repository_name, host) {
    let veracodeScanConfigs;
    let veracodeConfigFromOriginalRepo = await getVeracodeConfigFromRepo(octokit, owner, originalRepo, host);
    let veracodeConfigFromDefaultRepo = await getVeracodeConfigFromRepo(octokit, owner, default_organization_repository_name, host);

    if (veracodeConfigFromOriginalRepo !== null && veracodeConfigFromDefaultRepo !== null) {
        /** Config exists on source repo, merge the source repo config with org repo config */
        logger.info(`Config exists on the source repo, logic to merge source and default veracode.yml files for ${owner}/${originalRepo} analytics_repo: ${originalRepo} for the analytics_host: ${host}`);
        try {
            const originalRepofileContent = await yamlToJsonConverter(veracodeConfigFromOriginalRepo.data.content);
            const defaultRepofileContent = await yamlToJsonConverter(veracodeConfigFromDefaultRepo.data.content);
            veracodeScanConfigs = await mergeObjects(defaultRepofileContent, originalRepofileContent);
        } catch (error) {
            logger.warn(`Error while loading and merging the veracode config files for ${owner}/${originalRepo} analytics_repo: ${originalRepo} for the analytics_host: ${host}`, error);
            return;
        }
    } else if (veracodeConfigFromDefaultRepo !== null) {
        /** Config from default org repo */
        logger.info(`Config does not exists on the source repo, logic to read the default veracode.yml file on ${owner}/${originalRepo} analytics_repo: ${originalRepo} for the analytics_host: ${host}`);
        try {
            veracodeScanConfigs = await yamlToJsonConverter(veracodeConfigFromDefaultRepo.data.content);
        } catch (error) {
            logger.warn(`Error while loading the config from default repo for ${owner}/${originalRepo} analytics_repo: ${originalRepo} for the analytics_host: ${host}`, error);
            return;
        }
    } else {
        logger.info(`Config does not exist on the source and default repo, so failing the workflow run for ${owner}/${originalRepo} analytics_repo: ${originalRepo} for the analytics_host: ${host}`);
        return;
    }
    if(veracodeScanConfigs?.veracode_static_scan?.create_issue){
        await checkIfIssuesIsEnabled(octokit, owner, originalRepo, host)
    }
    return veracodeScanConfigs;
}

function iacPolicyPassed(result) {
    const lines = result.split('\n');
    lines.forEach(line => {
        if (line.includes('Policy Passed = true')) {
            return true;
        }
    })
    return false;
}

async function encryptSecret(publicKeyBase64, secretValue) {
    await sodium.ready;
    const publicKey = sodium.from_base64(publicKeyBase64, sodium.base64_variants.ORIGINAL);
    const secretBytes = sodium.from_string(secretValue);
    const encryptedBytes = sodium.crypto_box_seal(secretBytes, publicKey);
    return sodium.to_base64(encryptedBytes, sodium.base64_variants.ORIGINAL);
}

function maskSensitiveData(body) {
    logger.info(`Processing request payload in maskSensitiveData for the hostName ${body?.hostName}`);
    const sensitiveFields = new Set(['accessToken', 'veracodeApiId', 'veracodeApiKey', 'scaToken']);
    const maskedBody = {};
    for (const key in body) {
        const value = body[key];

        if (value !== undefined && value !== '') {
            maskedBody[key] = sensitiveFields.has(key)
                ? '****'
                : value;
        }
    }
    return maskedBody;
}

function encryptData (data, secretKey) {
    try {
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv("aes-256-gcm", secretKey, iv);

        let encrypted = cipher.update(data, "utf8");
        encrypted = Buffer.concat([encrypted, cipher.final()]);

        const authTag = cipher.getAuthTag();
        const encryptedToken = Buffer.concat([iv, authTag, encrypted]).toString("base64");

        return encryptedToken;
    } catch (error) {
        logger.error(`Encryption failed for the provided data. Error: ${error instanceof Error ? error.message : String(error)}`);
        return undefined;
    }
}

function decryptData(encryptedToken, secretKey) {
    try {
        const buffer = Buffer.from(encryptedToken, "base64");
        const iv = buffer.subarray(0, 12);
        const authTag = buffer.subarray(12, 28);
        const ciphertext = buffer.subarray(28);

        const decipher = crypto.createDecipheriv("aes-256-gcm", secretKey, iv);
        decipher.setAuthTag(authTag);

        let decrypted = decipher.update(ciphertext);
        decrypted = Buffer.concat([decrypted, decipher.final()]);

        return decrypted.toString("utf8");
    } catch (error) {
        logger.error(`Decryption failed. Invalid token or secret key. Error: ${error instanceof Error ? error.message : String(error)}`);
        return undefined;
    }
}

function encryptSensitiveFields(entity) {
    const {databaseSecretKey} = appConfig();
    sensitive_fields.forEach(field => {
        if (entity[field]) {
            const result = encryptData(entity[field], databaseSecretKey);
            entity[field] = typeof result === 'string' ? result : '';
        }
    });
    return entity;
}

function decryptSensitiveFields(entity) {
    const {databaseSecretKey} = appConfig();
    sensitive_fields.forEach(field => {
        if (entity[field]) {
            const result = decryptData(entity[field], databaseSecretKey);
            entity[field] = typeof result === 'string' ? result : '';
        }
    });
    return entity;
}

function computeHashHex(message, key_hex) {
    const key_bits = sjcl.codec.hex.toBits(key_hex);
    const hmac_bits = new sjcl.misc.hmac(key_bits, sjcl.hash.sha256).mac(message);
    const hmac = sjcl.codec.hex.fromBits(hmac_bits);
    return hmac;
}

function calulateDataSignature(apiKeyBytes, nonceBytes, dateStamp, data) {
    const { requestVersion } = appConfig();
    const kNonce = computeHashHex(nonceBytes, apiKeyBytes);
    const kDate = computeHashHex(dateStamp, kNonce);
    const kSig = computeHashHex(requestVersion, kDate);
    const kFinal = computeHashHex(data, kSig);
    return kFinal;
}

function newNonce() {
    const { nonceSize } = appConfig();
    return crypto.randomBytes(Number(nonceSize)).toString("hex").toUpperCase();
}

function toHexBinary(input) {
    return sjcl.codec.hex.fromBits(sjcl.codec.utf8String.toBits(input));
}

function calculateAuthorizationHeader(params) {
    const { authorizationScheme } = appConfig();
    const uriString = params.url;
    const data = `id=${params.id}&host=${params.host}&url=${uriString}&method=${params.method}`;
    const dateStamp = Date.now().toString();
    const nonceBytes = newNonce();
    const dataSignature = calulateDataSignature(params.key, nonceBytes, dateStamp, data);
    const authorizationParam = `id=${params.id},ts=${dateStamp},nonce=${toHexBinary(nonceBytes)},sig=${dataSignature}`;
    const header = authorizationScheme + " " + authorizationParam;
    return header;
}

async function importVeracodeRepo(hostName, token, orgName, repoName) {
    const timestamp = Date.now();
    const VERACODE_ORG_DIR = path.join(__dirname, `veracode-repo`);
    const TARGET_DIR = path.join(__dirname, `target-veracode-${orgName}-${timestamp}`);
    const { github_hostName, importUrl, importGithubCloudUrl, veracodeRepoCommitMsg, github_api_hostName, excludeFromUpdate } = appConfig();
    let workflowUrl = importGithubCloudUrl;
    if (hostName !== github_hostName) {
        workflowUrl = importUrl;
    }
    
    const repoUrl = `https://x-access-token:${token}@${hostName === github_api_hostName ? "github.com" : hostName}/${orgName}/${repoName}.git`;
    let importResposne;
    try {
        const git = simpleGit();

        /* Clone or reuse template repo **/
        if (fsExtra.existsSync(VERACODE_ORG_DIR)) {
            logger.info(`Host - ${hostName}, Reusing template repo at ${VERACODE_ORG_DIR}, pulling latest changes...`);
            const templateGit = simpleGit(VERACODE_ORG_DIR);
            await templateGit.fetch();
            await templateGit.reset(["--hard", "origin/main"]);
        } else {
            logger.info(`Host - ${hostName}, Cloning template repo into ${VERACODE_ORG_DIR}`);
            await git.clone(workflowUrl, VERACODE_ORG_DIR, ["--depth=1"]);
        }

        // Clone the target repo
        logger.info(`Host - ${hostName}, Cloning target repo into ${TARGET_DIR}`);
        await git.clone(repoUrl, TARGET_DIR);
        const repoGit = simpleGit(TARGET_DIR);

        await repoGit.addConfig("user.name", "Veracode");
        await repoGit.addConfig("user.email", "support@veracode.com");

        // Clean target repo
        const files = await fsPromise.readdir(TARGET_DIR);
        await Promise.all(
            files
                .filter((file) => !excludeFromUpdate.includes(file))
                .map((file) => fsExtra.remove(path.join(TARGET_DIR, file)))
        );

        // Copy files from template (parallel, always overwrite to propagate updates)
        const templateFiles = await fsPromise.readdir(VERACODE_ORG_DIR);

        await Promise.all(
            templateFiles
                .filter((file) => file !== ".git") // skip .git
                .map(async (file) => {
                    const srcPath = path.join(VERACODE_ORG_DIR, file);
                    const destPath = path.join(TARGET_DIR, file);

                    await fsExtra.copy(srcPath, destPath, { overwrite: true });
                    logger.info(`Host - ${hostName}, Synced ${file} from template to ${repoName}`);
                })
        );

        // Ensure branch "main" exists
        const branches = await repoGit.branch();
        if (!branches.all.includes("main")) {
            await repoGit.checkoutLocalBranch("main");
        } else {
            await repoGit.checkout("main");
        }

        // Commit + push
        await repoGit.add(".");
        await repoGit.commit(veracodeRepoCommitMsg);

        try {
            await repoGit.push("origin", "main");
            logger.info(`Repo updated and pushed to ${repoName} to the organisation ${orgName} for the hostName ${hostName}`);
            importResposne = {
                success: true,
                status: HttpStatusCode.Ok,
                message: `Repo updated and pushed to ${repoName} to the organisation ${orgName}`
            };
        } catch (error) {
            logger.error(`Git push failed for ${repoName}, hostName: ${hostName}`, error);
            importResposne = {
                success: false,
                status: HttpStatusCode.BadRequest,
                message: `Failed to push changes to the repository. Please check if your token has the required permissions.`,
                error: error.message,
            };
        }
    } catch (error) {
        logger.error(`Error during repo ${repoName} sync to the organisation ${orgName} for the hostName ${hostName}`, error);
        importResposne = {
            success: false,
            status: HttpStatusCode.InternalServerError,
            error: error.message || error,
        };
    } finally {
        // Fire-and-forget cleanup Target Directory
        fsPromise.rm(TARGET_DIR, { recursive: true, force: true })
            .then(() => logger.info(`Host - ${hostName}, Cleaned up ${TARGET_DIR}`))
            .catch(err => logger.error(`Host - ${hostName}, Cleanup failed for ${TARGET_DIR}`, err));
    }
    return importResposne;
}

function getHostName(senderUrl) {
    try {
        const url = new URL(senderUrl);
        return url.hostname;
    } catch {
        return appConfig().github_api_hostName; // fallback
    }
}

function getSrcclrUrl(region) {
    const { veracodeScanConfig } = appConfig();
    const scaAgentUrlMap = {
        [Region.EU]: veracodeScanConfig.scaAgentEuUrl,
        [Region.US]: veracodeScanConfig.scaAgentUsUrl,
        [Region.COM]: veracodeScanConfig.scaAgentCommercialUrl,
    };
    return scaAgentUrlMap[region] || veracodeScanConfig.scaAgentCommercialUrl;
}

const getJwtTokenByConfig = (appId, privateKey) => {
    if (!privateKey || typeof privateKey !== 'string' || !privateKey.includes('BEGIN RSA PRIVATE KEY')) {
        logger.error(`Invalid or missing private key.`);
        throw new Error('Invalid or missing private key.');
    }

    try {
        return jwt.sign(
            {
                iat: Math.floor(Date.now() / 1000), // issued at
                exp: Math.floor(Date.now() / 1000) + (2 * 60), // expires in 2 minutes
                iss: appId,
            },
            privateKey,
            { algorithm: 'RS256' }
        );
    } catch (error) {
        logger.error(`Failed to generate JWT: ${error.message}`);
        throw new Error('Failed to generate JWT token.');
    }
}

const getApiPathByHostName = (hostname) => {
    const { githubDomain, onPremApiPath, githubCloudApiPath } = appConfig();
    return hostname === githubDomain
        ? githubCloudApiPath
        : `${hostname}${onPremApiPath}`;
}

const mergeOrgStatus = (userOrgs, installedOrganizations, hostName, appSlug) =>{
    const installedMap = new Map(
        installedOrganizations?.map((org) => [
            org.name,
            {
                appStatus: org.appStatus,
                hostName: hostName,
                reason: org.reason
            }
        ])
    );

    return userOrgs?.map((org) => ({
        hostName: hostName,
        name: org.login,
        organizationId: org.id,
        installationUrl: `https://${hostName}/${hostName === appConfig().github_hostName ? 'apps' : 'github-apps'}/${appSlug}/installations/new/permissions?target_id=${org.id}`,
        status: installedMap?.get(org.login)?.appStatus || AppStatus.NotInstalled,
        reason: installedMap?.get(org.login)?.reason,
    }));
};

const buildOrgResponse = (org, appStatus, reason = '', extras = {}) => ({
    name: org.login,
    organizationId: org.id,
    appStatus,
    reason,
    ...extras
});

const buildOrgInstallationResponse = (org, hostName, appSlug) => ({
    hostName,
    name: org.name,
    organizationId: org.organizationId,
    appInstallationId: org.appInstallationId,
    ...(appSlug && { installationUrl: `https://${hostName}/${hostName === appConfig().github_hostName ? 'apps' : 'github-apps'}/${appSlug}/installations/new/permissions?target_id=${org.organizationId}` }),
    status: org.appStatus || org.status,
    reason: org.reason
});

async function isHostExist(hostName) {
    try {
        const { address } = await dns.lookup(hostName);
        return await isHostReachable(hostName, address);
    } catch (error) {
        logger.error(`Error resolving hostname ${hostName}: ${error.stack || error.message}`);
        return {
            isHostExist: false,
            message: `${hostName} does not exist or cannot be resolved.`,
        };
    }
}

function convertStringToArray(str) {
    if (str) {
        const arr = str?.split(',').map(item => `'${item.trim()}'`);
        return `[${arr.join(', ')}]`;
    }
    return  str;
}

async function isHostReachable(hostName, address, port = 443) {
    return new Promise((resolve) => {
        const socket = net.connect(port, address);

        socket.on("connect", () => {
            socket.end();
            logger.info(`${hostName} is reachable on port ${port}.`);
            resolve({
                isHostExist: true,
                message: `${hostName} is reachable on port ${port}.`,
            });
        });

        socket.on("error", () => {
            socket.destroy();
            logger.error(`${hostName} is not reachable. Inbound requests may be blocked.`);
            resolve({
                isHostExist: false,
                message: `${hostName} is not reachable. Inbound requests may be blocked.`,
            });
        });

        socket.setTimeout(appConfig().socketTimeOutForNsLookup, () => {
            socket.destroy();
            logger.error(`Timeout while checking ${hostName}. Please try again.`);
            resolve({
                isHostExist: false,
                message: `Timeout while checking ${hostName}. Please try again.`,
            });
        });
    }).catch((error) => {
        logger.error(`Error checking reachability for ${hostName}: ${error.stack || error.message}`);
        return {
            isHostExist: false,
            message: `Unexpected error occurred while checking ${hostName}.`,
        };
    });
}

/** 
 * Remove this method if triggerManualPushEvent working fine.
async function triggerManualPushEventOld(probot, eventHeaders, payload, appContext) {
    // Import push handler directly for manual scan flow
    const { push } = require("../handlers/push");

    logger.info(`Registering manual push handler. deliveryId: ${eventHeaders["x-github-delivery"]}, repo: ${payload.repository?.full_name}`);

    // Register only push event handler for this manual scan
    await probot.load((app) => {
        app.on("push", async (context) => {
            try {
                logger.info(`Manual push event received. repo: ${context.payload.repository?.full_name}, deliveryId: ${eventHeaders["x-github-delivery"]}`);

                await push(context, eventHeaders, appContext);
            } catch (error) {
                logger.error(`Manual push handler failed. Error: ${error.stack || error.message || error}`);
                throw error;
            }
        });
    });

    logger.info(`Triggering synthetic push event. deliveryId: ${eventHeaders["x-github-delivery"]}, repo: ${payload.repository?.full_name}`);

    // Trigger synthetic push event
    await probot.receive({
        id: eventHeaders["x-github-delivery"],
        name: "push",
        payload,
    });

    logger.info(`Synthetic push event processed successfully. deliveryId: ${eventHeaders["x-github-delivery"]}`);
    
} 
*/

function cloneJson(value) {
    return value ? JSON.parse(JSON.stringify(value)) : value;
}

async function triggerManualPushEvent(probot, eventHeaders, payload, appContext) {
    const { push } = require('../handlers/push');
    const deliveryId = eventHeaders["x-github-delivery"] || randomUUID();

    const payloadSnapshot = cloneJson(payload);

    const headersSnapshot = {
        ...eventHeaders,
        "x-github-event": "push",
        "x-github-delivery": deliveryId,
    };

    const githubInstallationId =
        payloadSnapshot?.installation?.id ||
        appContext?.appInstallationId;

    if (!githubInstallationId) {
        throw new Error(
            `GitHub App installation id is required to trigger manual push event. deliveryId: ${deliveryId}, repo: ${payloadSnapshot?.repository?.full_name}`
        );
    }

    logger.info(`Triggering manual push scan. deliveryId: ${deliveryId}, repo: ${payloadSnapshot.repository?.full_name}, sha: ${payloadSnapshot.after || payloadSnapshot.head_commit?.id}`);

    const octokit = await probot.auth(githubInstallationId);

    const manualContext = {
        id: deliveryId,
        name: "push",
        payload: payloadSnapshot,
        octokit,
    };

    await push(manualContext, headersSnapshot, appContext);

    logger.info(`Manual push scan processed successfully. deliveryId: ${deliveryId}, repo: ${payloadSnapshot.repository?.full_name}`);
}


function validateManualScanInput({ hostName, organizationId, installationId, repositoryName, repoFullPath,}) {
    const missingFields = [];

    if (!hostName) missingFields.push("hostName");
    if (!organizationId) missingFields.push("organizationId");
    if (!installationId) missingFields.push("installationId");

    if (!repositoryName && !repoFullPath) {
        missingFields.push("repositoryName or repoFullPath");
    }

    if (missingFields.length > 0) {
        return `Missing required field(s): ${missingFields.join(", ")}`;
    }

    return null;
}

function buildManualPushPayload({ repository, organization, appInstallationId, analysisBranch, commitSha,}) {
    return {
        ref: `refs/heads/${analysisBranch}`,
        before: "0000000000000000000000000000000000000000",
        after: commitSha,
        created: false,
        deleted: false,
        forced: false,
        repository: {
            id: repository.id,
            name: repository.name,
            full_name: repository.full_name,
            private: repository.private,
            language: repository.language,
            archived: repository.archived,
            default_branch: repository.default_branch,
            html_url: repository.html_url,
            clone_url: repository.clone_url,
            owner: {
                login: organization.name,
                type: repository.owner?.type || "Organization",
                id: organization.organizationId,
            },
        },
        installation: {
            id: Number(appInstallationId),
        },
        commits: [],
        head_commit: {
            id: commitSha,
            message: "Manual scan execution",
            timestamp: new Date().toISOString(),
            url: repository.html_url
                ? `${repository.html_url}/commit/${commitSha}`
                : undefined,
            author: {
                name: "manual-scan",
                email: "manual-scan@users.noreply.github.com",
            },
            committer: {
                name: "manual-scan",
                email: "manual-scan@users.noreply.github.com",
            },
            added: [],
            removed: [],
            modified: [],
        },
    };
}

function buildManualPushHeaders({
    originalHeaders = {},
    hostName,
}) {
    return {
        ...originalHeaders,
        "x-github-event": "push",
        "x-github-delivery": randomUUID(),
        "x-github-enterprise-host": hostName,
    };
}

const removeNullAndUndefined = (obj) => {
    return Object.fromEntries(
        Object.entries(obj).filter(
            ([_, value]) => value !== null && value !== undefined
        )
    );
};

const toNullableDate = (value) => {
    if (!value) {
        return null;
    }

    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value;
    }

    const date = new Date(value);

    return Number.isNaN(date.getTime()) ? null : date;
};

const getHostNameFromUrl = (url) => {
    if (!url) {
        return null;
    }

    try {
        return new URL(url).hostname;
    } catch {
        return null;
    }
};

/**
 * Run fn over items with at most `concurrency` in flight; one rejection does not stop the rest.
 *
 * @returns {Promise<Array<{status: string, value?: *, reason?: *}>>} Promise.allSettled-shaped results, in input order
 */
async function mapConcurrent(items, fn, concurrency = 8) {
    const settledResults = [];
    const inFlight = new Set();

    for (const item of items) {
        const settled = Promise.resolve(item).then(fn).then(
            (value) => ({ status: 'fulfilled', value }),
            (reason) => ({ status: 'rejected', reason })
        );
        settledResults.push(settled);

        const tracked = settled.then(() => inFlight.delete(tracked));
        inFlight.add(tracked);

        if (inFlight.size >= concurrency) {
            await Promise.race(inFlight);
        }
    }

    return Promise.all(settledResults);
}

module.exports = {
    shouldRunForRepository,
    shouldRunScanType,
    getAutoBuildEvent,
    getVeracodeConfigFromRepo,
    shouldExecuteSandboxAndPolicyScan,
    yamlToJsonConverter,
    mergeObjects,
    getRepoGroupConfig,
    getLineNumber,
    getAppConfigFromRepo,
    checkIfIssuesIsEnabled,
    prepareDispatchEventObject,
    getDefaultBranch,
    getChecksStatus,
    readVeracodeConfigFile,
    getPrimaryLanguage,
    iacPolicyPassed,
    maskSensitiveData,
    encryptData,
    decryptData,
    computeHashHex,
    calulateDataSignature,
    newNonce,
    toHexBinary,
    calculateAuthorizationHeader,
    encryptSensitiveFields,
    decryptSensitiveFields,
    encryptSecret,
    importVeracodeRepo,
    getHostName,
    getSrcclrUrl,
    getJwtTokenByConfig,
    getApiPathByHostName,
    mergeOrgStatus,
    isHostReachable,
    isHostExist,
    convertStringToArray,
    buildOrgResponse,
    buildOrgInstallationResponse,
    triggerManualPushEvent,
    validateManualScanInput,
    buildManualPushPayload,
    buildManualPushHeaders,
    removeNullAndUndefined,
    getHostNameFromUrl,
    toNullableDate,
    mapConcurrent
};