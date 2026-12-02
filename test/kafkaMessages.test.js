const { ScmEnum, VeracodeScanEnum, ScanConclusionEnum, ScanStatusEnum } = require("@repo-tools/repo-tools-ci-kafka");
const {
    createInstallationMessages,
    createScanMessage,
    getScanType,
    getScanConclusion,
    getScanResultsUrl,
    getScanStatus,
 } = require("../src/utils/kafkaMessages");
const createdPayload = require("./fixtures/payloads/installation.created.json");
const deletedPayload = require("./fixtures/payloads/installation.deleted.json");
const addedPayload = require("./fixtures/payloads/installation_repositories.added.json");
const removedPayload = require("./fixtures/payloads/installation_repositories.removed.json");
const createdWithVeracodePayload = require("./fixtures/payloads/installation.created.with.veracode.json");
const checkRunIaCPayload = require("./fixtures/payloads/check_run_iac.json");
const checkRunSCAPayload = require("./fixtures/payloads/check_run_sca.json");
const checkRunStaticPolicyPayload = require("./fixtures/payloads/check_run_static_policy.json");
const checkRunStaticPipelinePayload = require("./fixtures/payloads/check_run_static_pipeline.json");
const checkRunInvalidScanPayload = require("./fixtures/payloads/check_run_invalid_scan.json");
const InvalidScanTypeError = require('../src/errors/InvalidScanTypeError');
const InvalidScanConclusionError = require("../src/errors/InvalidScanConclusionError");
const InvalidScanStatusError = require("../src/errors/InvalidScanStatusError");

const installation_payloads = [
    [createdPayload, createdPayload.repositories, false],
    [deletedPayload, deletedPayload.repositories, true],
    [addedPayload, addedPayload.repositories_added, false],
    [removedPayload, removedPayload.repositories_removed, true]
];

describe("kafkaMessages", () => {

    describe("createInstallationMessage", () => {
        it("Should create installation messages for all repos", () => {
            installation_payloads.forEach(([payload, payloadRepos, shouldDelete]) => {
                const installationMessages = createInstallationMessages(payload.installation, payloadRepos, shouldDelete);
                expect(installationMessages).toHaveLength(payloadRepos.length);

                const expectedInstallation = payload.installation;
                for (let index = 0; index < installationMessages.length; index++) {
                    const installationMessage = installationMessages[index];
                    const expectedRepo = payloadRepos[index];

                    expect(installationMessage).toHaveProperty("key", String(expectedInstallation.id));
                    expect(installationMessage).toHaveProperty("value");

                    const parsedPayload = JSON.parse(installationMessage.value);
                    expect(parsedPayload).toHaveProperty("scmApplication");
                    expect(parsedPayload).toHaveProperty("repo");
                    expect(parsedPayload).not.toHaveProperty("scan");

                    expect(parsedPayload.scmApplication).toHaveProperty("scm", ScmEnum.GitHub);
                    expect(parsedPayload.scmApplication).toHaveProperty("scmAppInstallId", String(payload.installation.id));
                    expect(parsedPayload.scmApplication).toHaveProperty("scmOrgId", String(expectedInstallation.account.id));
                    expect(parsedPayload.scmApplication).toHaveProperty("scmOrgName", expectedInstallation.account.login);

                    expect(parsedPayload.repo).toHaveProperty("name", expectedRepo.full_name);
                    expect(parsedPayload.repo).toHaveProperty("scmRepoId", String(expectedRepo.id));
                    expect(parsedPayload.repo).toHaveProperty("scmUrl","https://github.com/" + expectedRepo.full_name);
                    expect(parsedPayload.repo).not.toHaveProperty("defaultBranch");
                    expect(parsedPayload.repo).toHaveProperty("shouldDelete", shouldDelete);
                    expect(parsedPayload.repo).not.toHaveProperty("resultsUrl");
                };

                shouldDelete = !shouldDelete;
            });
        });

        it("Should not create installation messages for veracode repo", () => {
                const installationMessages = createInstallationMessages(createdWithVeracodePayload.installation, createdWithVeracodePayload.repositories, false);
                expect(installationMessages).toHaveLength(createdWithVeracodePayload.repositories.length - 1);

                for (let index = 0; index < installationMessages.length; index++) {
                    const installationMessage = installationMessages[index];

                    const parsedPayload = JSON.parse(installationMessage.value);
                    const repoName = parsedPayload.repo.name;

                    expect(repoName).not.toBe("veracode");
                };

            });
    });

    describe("getScanType", () => {
        it('Should return IAC', () => {
            expect(getScanType(checkRunIaCPayload.check_run.name)).toBe(VeracodeScanEnum.Iac);
        });
        it('Should return SCA', () => {
            expect(getScanType(checkRunSCAPayload.check_run.name)).toBe(VeracodeScanEnum.Sca);
        });
        it('Should return STATIC when static policy scan', () => {
            expect(getScanType(checkRunStaticPolicyPayload.check_run.name)).toBe(VeracodeScanEnum.Static);
        });
        it('Invalid scan type when static pipeline scan', () => {
            expect(() => {
                getScanType(checkRunInvalidScanPayload.check_run.name);
            }).toThrowError(InvalidScanTypeError);
        });
        it('Invalid scan type should throw an error', () => {
            expect(() => {
                getScanType(checkRunInvalidScanPayload.check_run.name);
            }).toThrowError(InvalidScanTypeError);
        });
    })

    describe("getScanConclusion", () => {
        it("Should return correct scan conclusion", () => {
            expect(getScanConclusion(checkRunIaCPayload.check_run.conclusion)).toBe(ScanConclusionEnum.Passed);
        });
        it('Invalid scan conclusion should throw an error', () => {
            expect(() => {
                getScanConclusion("pending");
            }).toThrowError(InvalidScanConclusionError);
        });
    })

    describe("getScanResultsUrl", () => {
        it("Should return correct scan results url", () => {
            const resultsUrl = "https://analysiscenter.veracode.com/auth/index.jsp#ViewReportsResultSummary:42786:2161857:37030255";
            expect(getScanResultsUrl(checkRunStaticPolicyPayload.check_run.output)).toBe(resultsUrl);
        });
        it("Should return undefined because invalid scan results url", () => {
            expect(getScanResultsUrl(checkRunInvalidScanPayload.check_run.output)).toBeUndefined();
        });
    })

    describe("getScanStatus", () => {
        it("Should return correct scan status", () => {
            expect(getScanStatus(checkRunStaticPipelinePayload.check_run.status)).toBe(ScanStatusEnum.Completed);
        });
        it('Unexpected scan status for check run event should throw an error', () => {
            expect(() => {
                getScanStatus(checkRunInvalidScanPayload.check_run.status);
            }).toThrowError(InvalidScanStatusError);
        });
    })

    describe("createCheckRunMessage", () => {
        it("Should create checkrun messages with scan info for IAC scan", () => {
            const repo = checkRunIaCPayload.repository;
            const checkRun = checkRunIaCPayload.check_run;
            const checkSuite = checkRunIaCPayload.check_run.check_suite;

            const checkRunMessage = createScanMessage(checkRun, repo,
                checkRunIaCPayload.installation, checkRunIaCPayload.organization);

            const parsedPayload = JSON.parse(checkRunMessage[0].value);
            expect(parsedPayload).toHaveProperty("scmApplication");
            expect(parsedPayload).toHaveProperty("repo");
            expect(parsedPayload).toHaveProperty("scan");

            expect(parsedPayload.scmApplication).toHaveProperty("scm", ScmEnum.GitHub);
            expect(parsedPayload.scmApplication).toHaveProperty("scmAppInstallId", String(checkRunIaCPayload.installation.id));
            expect(parsedPayload.scmApplication).toHaveProperty("scmOrgId", String(checkRunIaCPayload.organization.id));
            expect(parsedPayload.scmApplication).toHaveProperty("scmOrgName", checkRunIaCPayload.organization.login);

            expect(parsedPayload.repo).toHaveProperty("name", repo.full_name);
            expect(parsedPayload.repo).toHaveProperty("scmRepoId", String(repo.id));
            expect(parsedPayload.repo).toHaveProperty("scmUrl", repo.html_url);
            expect(parsedPayload.repo).toHaveProperty("defaultBranch", repo.default_branch);
            expect(parsedPayload.repo).toHaveProperty("shouldDelete", false);
            expect(parsedPayload.repo).not.toHaveProperty("resultsUrl");

            expect(parsedPayload.scan).toHaveProperty("scmScanId", String(checkRun.id));
            expect(parsedPayload.scan).toHaveProperty("scmGroupId", String(checkSuite.id));
            expect(parsedPayload.scan).toHaveProperty("branch", checkSuite.head_branch);
            expect(parsedPayload.scan).toHaveProperty("conclusion", getScanConclusion(checkRun.conclusion));
            expect(parsedPayload.scan).toHaveProperty("scanType", getScanType(checkRun.name));
            expect(parsedPayload.scan).toHaveProperty("scmCreatedAt", checkRun.started_at);
            expect(parsedPayload.scan).toHaveProperty("scmScanUrl", checkRun.html_url);
            expect(parsedPayload.scan).toHaveProperty("scmUpdatedAt", checkRun.completed_at);
            expect(parsedPayload.scan).toHaveProperty("sha", checkSuite.head_sha);
            expect(parsedPayload.scan).toHaveProperty("groupScanDate", checkSuite.created_at);
            expect(parsedPayload.scan).toHaveProperty("status", getScanStatus(checkRun.status));
        });
        it("Should create checkrun messages with scan info for SAST policy scan", () => {
            const repo = checkRunStaticPolicyPayload.repository;
            const checkRun = checkRunStaticPolicyPayload.check_run;
            const checkSuite = checkRunStaticPolicyPayload.check_run.check_suite;

            const checkRunMessage = createScanMessage(checkRun, repo,
                checkRunStaticPolicyPayload.installation, checkRunStaticPolicyPayload.organization);

            const parsedPayload = JSON.parse(checkRunMessage[0].value);
            expect(parsedPayload).toHaveProperty("scmApplication");
            expect(parsedPayload).toHaveProperty("repo");
            expect(parsedPayload).toHaveProperty("scan");

            expect(parsedPayload.scmApplication).toHaveProperty("scm", ScmEnum.GitHub);
            expect(parsedPayload.scmApplication).toHaveProperty("scmAppInstallId", String(checkRunStaticPolicyPayload.installation.id));
            expect(parsedPayload.scmApplication).toHaveProperty("scmOrgId", String(checkRunStaticPolicyPayload.organization.id));
            expect(parsedPayload.scmApplication).toHaveProperty("scmOrgName", checkRunStaticPolicyPayload.organization.login);

            expect(parsedPayload.repo).toHaveProperty("name", repo.full_name);
            expect(parsedPayload.repo).toHaveProperty("scmRepoId", String(repo.id));
            expect(parsedPayload.repo).toHaveProperty("scmUrl", repo.html_url);
            expect(parsedPayload.repo).toHaveProperty("defaultBranch", repo.default_branch);
            expect(parsedPayload.repo).toHaveProperty("shouldDelete", false);
            expect(parsedPayload.repo).toHaveProperty("resultsUrl", getScanResultsUrl(checkRun.output));

            expect(parsedPayload.scan).toHaveProperty("scmScanId", String(checkRun.id));
            expect(parsedPayload.scan).toHaveProperty("scmGroupId", String(checkSuite.id));
            expect(parsedPayload.scan).toHaveProperty("branch", checkSuite.head_branch);
            expect(parsedPayload.scan).toHaveProperty("conclusion", getScanConclusion(checkRun.conclusion));
            expect(parsedPayload.scan).toHaveProperty("scanType", getScanType(checkRun.name));
            expect(parsedPayload.scan).toHaveProperty("scmCreatedAt", checkRun.started_at);
            expect(parsedPayload.scan).toHaveProperty("scmScanUrl", checkRun.html_url);
            expect(parsedPayload.scan).toHaveProperty("scmUpdatedAt", checkRun.completed_at);
            expect(parsedPayload.scan).toHaveProperty("sha", checkSuite.head_sha);
            expect(parsedPayload.scan).toHaveProperty("groupScanDate", checkSuite.created_at);
            expect(parsedPayload.scan).toHaveProperty("status", getScanStatus(checkRun.status));
        });
    });
});
