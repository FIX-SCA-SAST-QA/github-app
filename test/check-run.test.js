// Set up required Kafka environment variables before any imports
process.env.KAFKA_CLIENT_ID = 'test-client-id';
process.env.KAFKA_BROKERS = 'localhost:9092';
process.env.KAFKA_TOPIC = 'test-topic';

const {checkRun, produceKafkaCheckRunMessage, shouldProcessCheckRun} = require('../src/handlers/check-run');
const checkRunIaCPayload = require("./fixtures/payloads/check_run_iac.json");
const checkRunSCAPayload = require("./fixtures/payloads/check_run_sca.json");
const checkRunStaticPolicyPayload = require("./fixtures/payloads/check_run_static_policy.json");
const checkRunStaticPipelinePayload = require("./fixtures/payloads/check_run_static_pipeline.json");
const { publishMessagesToKafka } = require("../src/services/kafkaProducer");
const InvalidScanTypeError = require("../src/errors/InvalidScanTypeError");
const {static_policy_scan_name, iac_scan_name, sca_scan_name} = require("../src/constant");

jest.mock("../src/services/kafkaProducer");

describe('shouldProcessCheckRun', () => {
  let ogEnvAppId;
  beforeAll(() => {
    ogEnvAppId = process.env.APP_ID;
    process.env.APP_ID = '1';
  });

  afterAll(() => {
    process.env.APP_ID = ogEnvAppId;
  });

  test('should return TRUE when all conditions are met for static policy scans', () => {
    expect(shouldProcessCheckRun(1, "branch", "branch", static_policy_scan_name)).toBe(true);
  });

  test('should return TRUE when all conditions are met for iac scans', () => {
    expect(shouldProcessCheckRun(1, "branch", "branch", iac_scan_name)).toBe(true);
  });

  test('should return TRUE when all conditions are met for sca scans', () => {
    expect(shouldProcessCheckRun(1, "branch", "branch", sca_scan_name.toUpperCase())).toBe(true);
  });

  test('should return FALSE when app id from check run does not match app id env var', () => {
    expect(shouldProcessCheckRun(2, "branch", "branch", sca_scan_name)).toBe(false);
  })

  test('should return FALSE when app id from check run does not match app id env var', () => {
    expect(shouldProcessCheckRun(1, "branch1", "branch2", sca_scan_name)).toBe(false);
  })

  test('should return FALSE when check run is ', () => {
    expect(shouldProcessCheckRun(1, "branch1", "branch2", iac_scan_name)).toBe(false);
  })

  test('should return FALSE when check run is not an approved scan type', () => {
    expect(shouldProcessCheckRun(1, "branch1", "branch1", "sca")).toBe(false);
  })
})

describe("Handle checkrun events correctly", () => {
  beforeEach(async () => {
    jest.clearAllMocks();
  })

  test('Checkrun is executed', async () => {
    await checkRun(checkRunIaCPayload);
  })

  test('Should call Kafka produce function with correct parameters for IaC scans', async () => {
    await produceKafkaCheckRunMessage(checkRunIaCPayload);

    const expectedMessages = [{ "key": "50768815", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50768815\",\"scmOrgId\":\"139263714\",\"scmOrgName\":\"SP-Repo-Org\",\"shouldDelete\":false\},\"repo\":{\"name\":\"SP-Repo-Org/HelloWorld\",\"scmRepoId\":\"666083966\",\"scmUrl\":\"https://github.com/SP-Repo-Org/HelloWorld\",\"defaultBranch\":\"main\",\"shouldDelete\":false},\"scan\":{\"scmScanId\":\"25003709840\",\"scmGroupId\":\"23812941568\",\"branch\":\"main\",\"conclusion\":\"PASSED\",\"scanType\":\"IAC\",\"scmCreatedAt\":\"2024-05-15T13:54:58Z\",\"scmScanUrl\":\"https://github.com/SP-Repo-Org/HelloWorld/runs/25003709840\",\"scmUpdatedAt\":\"2024-05-15T13:55:39Z\",\"sha\":\"ec033c232548f6b69b0474aa23cce607927f3abd\",\"groupScanDate\":\"2024-05-15T13:54:44Z\",\"status\":\"COMPLETED\"}}" }];
    expect(publishMessagesToKafka).toHaveBeenCalledWith(expectedMessages);
  });

  test('Should call Kafka produce function with correct parameters for sca scans', async () => {
    await produceKafkaCheckRunMessage(checkRunSCAPayload);

    const expectedMessages = [{ "key": "50768815", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50768815\",\"scmOrgId\":\"139263714\",\"scmOrgName\":\"SP-Repo-Org\",\"shouldDelete\":false\},\"repo\":{\"name\":\"SP-Repo-Org/example-java-gradle\",\"scmRepoId\":\"805067589\",\"scmUrl\":\"https://github.com/SP-Repo-Org/example-java-gradle\",\"defaultBranch\":\"main\",\"shouldDelete\":false},\"scan\":{\"scmScanId\":\"25390958547\",\"scmGroupId\":\"24154752503\",\"branch\":\"main\",\"conclusion\":\"PASSED\",\"scanType\":\"SCA\",\"scmCreatedAt\":\"2024-05-24T17:48:03Z\",\"scmScanUrl\":\"https://github.com/SP-Repo-Org/example-java-gradle/runs/25390958547\",\"scmUpdatedAt\":\"2024-05-24T17:49:09Z\",\"sha\":\"5873958f138e83ab9d7794d69a9f0385ef5e6666\",\"groupScanDate\":\"2024-05-24T17:05:43Z\",\"status\":\"COMPLETED\"}}" }];
    expect(publishMessagesToKafka).toHaveBeenCalledWith(expectedMessages);
  });

  test('Should call Kafka produce function with correct parameters for static scans - completed policy with scan results url', async () => {
    await produceKafkaCheckRunMessage(checkRunStaticPolicyPayload);

    const expectedMessages = [{"key": "51495585", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"51495585\",\"scmOrgId\":\"158200481\",\"scmOrgName\":\"klynch-workflow\",\"shouldDelete\":false\},\"repo\":{\"name\":\"klynch-workflow/vulnado-cloned\",\"scmRepoId\":\"810049509\",\"scmUrl\":\"https://github.com/klynch-workflow/vulnado-cloned\",\"defaultBranch\":\"main\",\"shouldDelete\":false,\"resultsUrl\":\"https://analysiscenter.veracode.com/auth/index.jsp#ViewReportsResultSummary:42786:2161857:37030255\"},\"scan\":{\"scmScanId\":\"25855429156\",\"scmGroupId\":\"24573267593\",\"branch\":\"main\",\"conclusion\":\"PASSED\",\"scanType\":\"STATIC\",\"scmCreatedAt\":\"2024-06-05T17:58:54Z\",\"scmScanUrl\":\"https://github.com/klynch-workflow/vulnado-cloned/runs/25855429156\",\"scmUpdatedAt\":\"2024-06-05T18:10:10Z\",\"sha\":\"19be0a32ff9ddbef81bc24ada2c588b86cadb84a\",\"groupScanDate\":\"2024-06-05T17:58:44Z\",\"status\":\"COMPLETED\"}}"}];
    expect(publishMessagesToKafka).toHaveBeenCalledWith(expectedMessages);
  });

  test('Should throw an InvalidScanTypeError when pipeline scan is processed', async () => {
    try {
      await produceKafkaCheckRunMessage(checkRunStaticPipelinePayload);
      expect(false).toEqual(true);
    } catch (error) {
      expect(error instanceof InvalidScanTypeError).toBe(true);
    }
  });
});
