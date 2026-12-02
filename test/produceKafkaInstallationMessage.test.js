// Set up required Kafka environment variables before any imports
process.env.KAFKA_CLIENT_ID = 'test-client-id';
process.env.KAFKA_BROKERS = 'localhost:9092';
process.env.KAFKA_TOPIC = 'test-topic';

const createdPayload = require("./fixtures/payloads/installation.created.json");
const deletedPayload = require("./fixtures/payloads/installation.deleted.json");
const addedPayload = require("./fixtures/payloads/installation_repositories.added.json");
const removedPayload = require("./fixtures/payloads/installation_repositories.removed.json");
const { produceKafkaInstallationMessages } = require('../src/handlers/installation');
const { publishMessagesToKafka } = require("../src/services/kafkaProducer");

jest.mock("../src/services/kafkaProducer");

describe("Produce Kafka Installation Message", () => {
  beforeEach(async () => {
    jest.clearAllMocks();
  })

  describe("installation.created event", () => {
    test('Should call Kafka produce function with correct parameters', async () => {
      await produceKafkaInstallationMessages(createdPayload);

      const expectedMessages = [{"key": "50428247", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50428247\",\"scmOrgId\":\"158174037\",\"scmOrgName\":\"dglodichWrkFlws\",\"shouldDelete\":false},\"repo\":{\"name\":\"dglodichWrkFlws/workflow-testing\",\"scmRepoId\":\"750351953\",\"scmUrl\":\"https://github.com/dglodichWrkFlws/workflow-testing\",\"shouldDelete\":false}}"}, {"key": "50428247", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50428247\",\"scmOrgId\":\"158174037\",\"scmOrgName\":\"dglodichWrkFlws\",\"shouldDelete\":false},\"repo\":{\"name\":\"dglodichWrkFlws/vulnado\",\"scmRepoId\":\"750488999\",\"scmUrl\":\"https://github.com/dglodichWrkFlws/vulnado\",\"shouldDelete\":false}}"}, {"key": "50428247", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50428247\",\"scmOrgId\":\"158174037\",\"scmOrgName\":\"dglodichWrkFlws\",\"shouldDelete\":false},\"repo\":{\"name\":\"dglodichWrkFlws/emojifier-demo\",\"scmRepoId\":\"750922337\",\"scmUrl\":\"https://github.com/dglodichWrkFlws/emojifier-demo\",\"shouldDelete\":false}}"}, {"key": "50428247", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50428247\",\"scmOrgId\":\"158174037\",\"scmOrgName\":\"dglodichWrkFlws\",\"shouldDelete\":false},\"repo\":{\"name\":\"dglodichWrkFlws/apps-with-graphql\",\"scmRepoId\":\"750949036\",\"scmUrl\":\"https://github.com/dglodichWrkFlws/apps-with-graphql\",\"shouldDelete\":false}}"}, {"key": "50428247", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50428247\",\"scmOrgId\":\"158174037\",\"scmOrgName\":\"dglodichWrkFlws\",\"shouldDelete\":false},\"repo\":{\"name\":\"dglodichWrkFlws/old_veracode\",\"scmRepoId\":\"751371953\",\"scmUrl\":\"https://github.com/dglodichWrkFlws/old_veracode\",\"shouldDelete\":false}}"}, {"key": "50428247", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50428247\",\"scmOrgId\":\"158174037\",\"scmOrgName\":\"dglodichWrkFlws\",\"shouldDelete\":false},\"repo\":{\"name\":\"dglodichWrkFlws/restful-api-express-mongoose\",\"scmRepoId\":\"751537705\",\"scmUrl\":\"https://github.com/dglodichWrkFlws/restful-api-express-mongoose\",\"shouldDelete\":false}}"}, {"key": "50428247", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50428247\",\"scmOrgId\":\"158174037\",\"scmOrgName\":\"dglodichWrkFlws\",\"shouldDelete\":false},\"repo\":{\"name\":\"dglodichWrkFlws/test-probot-app\",\"scmRepoId\":\"751832265\",\"scmUrl\":\"https://github.com/dglodichWrkFlws/test-probot-app\",\"shouldDelete\":false}}"}];
      expect(publishMessagesToKafka).toHaveBeenCalledWith(expectedMessages);
    });
  });

  describe("installation.deleted event", () => {
    test('Should call Kafka produce function with correct parameters', async () => {
      await produceKafkaInstallationMessages(deletedPayload);

      const expectedMessages = [{"key": "50428247", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50428247\",\"scmOrgId\":\"158174037\",\"scmOrgName\":\"dglodichWrkFlws\",\"shouldDelete\":true}}"}];
      expect(publishMessagesToKafka).toHaveBeenCalledWith(expectedMessages);
    });
  });

  describe("installation_repositories.added event", () => {
    test('Should call Kafka produce function with correct parameters', async () => {
      await produceKafkaInstallationMessages(addedPayload);

      const expectedMessages = [{"key": "50428247", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50428247\",\"scmOrgId\":\"158174037\",\"scmOrgName\":\"dglodichWrkFlws\",\"shouldDelete\":false},\"repo\":{\"name\":\"dglodichWrkFlws/addRepo\",\"scmRepoId\":\"796744795\",\"scmUrl\":\"https://github.com/dglodichWrkFlws/addRepo\",\"shouldDelete\":false}}"}];
      expect(publishMessagesToKafka).toHaveBeenCalledWith(expectedMessages);
    });
  });

  describe("installation_repositories.removed event", () => {
    test('Should call Kafka produce function with correct parameters', async () => {
      await produceKafkaInstallationMessages(removedPayload);

      const expectedMessages = [{"key": "50428247", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50428247\",\"scmOrgId\":\"158174037\",\"scmOrgName\":\"dglodichWrkFlws\",\"shouldDelete\":false},\"repo\":{\"name\":\"dglodichWrkFlws/workflow-testing\",\"scmRepoId\":\"750351953\",\"scmUrl\":\"https://github.com/dglodichWrkFlws/workflow-testing\",\"shouldDelete\":true}}"}, {"key": "50428247", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50428247\",\"scmOrgId\":\"158174037\",\"scmOrgName\":\"dglodichWrkFlws\",\"shouldDelete\":false},\"repo\":{\"name\":\"dglodichWrkFlws/apps-with-graphql\",\"scmRepoId\":\"750949036\",\"scmUrl\":\"https://github.com/dglodichWrkFlws/apps-with-graphql\",\"shouldDelete\":true}}"}, {"key": "50428247", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50428247\",\"scmOrgId\":\"158174037\",\"scmOrgName\":\"dglodichWrkFlws\",\"shouldDelete\":false},\"repo\":{\"name\":\"dglodichWrkFlws/old_veracode\",\"scmRepoId\":\"751371953\",\"scmUrl\":\"https://github.com/dglodichWrkFlws/old_veracode\",\"shouldDelete\":true}}"}, {"key": "50428247", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50428247\",\"scmOrgId\":\"158174037\",\"scmOrgName\":\"dglodichWrkFlws\",\"shouldDelete\":false},\"repo\":{\"name\":\"dglodichWrkFlws/restful-api-express-mongoose\",\"scmRepoId\":\"751537705\",\"scmUrl\":\"https://github.com/dglodichWrkFlws/restful-api-express-mongoose\",\"shouldDelete\":true}}"}, {"key": "50428247", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50428247\",\"scmOrgId\":\"158174037\",\"scmOrgName\":\"dglodichWrkFlws\",\"shouldDelete\":false},\"repo\":{\"name\":\"dglodichWrkFlws/test-probot-app\",\"scmRepoId\":\"751832265\",\"scmUrl\":\"https://github.com/dglodichWrkFlws/test-probot-app\",\"shouldDelete\":true}}"}, {"key": "50428247", "value": "{\"scmApplication\":{\"scm\":\"GITHUB\",\"scmAppInstallId\":\"50428247\",\"scmOrgId\":\"158174037\",\"scmOrgName\":\"dglodichWrkFlws\",\"shouldDelete\":false},\"repo\":{\"name\":\"dglodichWrkFlws/test-app\",\"scmRepoId\":\"796744795\",\"scmUrl\":\"https://github.com/dglodichWrkFlws/test-app\",\"shouldDelete\":true}}"}];
      expect(publishMessagesToKafka).toHaveBeenCalledWith(expectedMessages);
    });
  });
});
