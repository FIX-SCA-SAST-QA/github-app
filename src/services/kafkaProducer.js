const { Kafka, logLevel, Partitioners } = require("kafkajs");
const logger = require('../utils/logging');
const dotenv = require("dotenv");

dotenv.config({ path: ".env.local" });

if (!process.env.KAFKA_CLIENT_ID)
  throw new Error("Missing environment variable KAFKA_CLIENT_ID");
const kafkaClientId = process.env.KAFKA_CLIENT_ID;

if (!process.env.KAFKA_BROKERS)
  throw new Error("Missing environment variable KAFKA_BROKERS");
const kafkaBrokers = process.env.KAFKA_BROKERS;

if (!process.env.KAFKA_TOPIC)
  throw new Error("Missing environment variable KAFKA_TOPIC");
const kafkaTopic = process.env.KAFKA_TOPIC;

let kafka;
let createTopic;
if (process.env.KAFKA_SASL_MECHANISM === "plain") {
  createTopic = false;
  if (!process.env.KAFKA_USERNAME)
    throw new Error("Missing environment variable KAFKA_USERNAME");

  if (!process.env.KAFKA_PASSWORD)
    throw new Error("Missing environment variable KAFKA_PASSWORD");

  const kafkaSaslOptions = {
    mechanism: "plain",
    username: process.env.KAFKA_USERNAME,
    password: process.env.KAFKA_PASSWORD,
  };

  const kafkaSASLConfig = {
    clientId: kafkaClientId,
    brokers: kafkaBrokers?.split(",") ?? [],
    ssl: true,
    logLevel: logLevel.INFO,
    sasl: kafkaSaslOptions,
  };
  kafka = new Kafka(kafkaSASLConfig);
} else {
  createTopic = true;
  const kafkaPlainConfig = {
    clientId: kafkaClientId,
    brokers: kafkaBrokers?.split(",") ?? [],
  };

  kafka = new Kafka(kafkaPlainConfig);
}

let producer;

const createKafkaProducer = () => {
  try {
    return kafka.producer({
      createPartitioner: Partitioners.DefaultPartitioner,
      allowAutoTopicCreation: Boolean(createTopic),
      maxInFlightRequests: 100,
    });
  } catch (error) {
    logger.error(`Error inside createKafkaProducer - ${error}`);
  }
};

const MESSAGE_CHUNK_SIZE = 500;

const sendMessagesInChunksToKafka = async (messages, chunkSize) => {
  try {
    let messageChunkCount = 1;
    const totalMessageChunks = Math.ceil(messages.length/chunkSize);
    for (let i = 0; i < messages.length; i += chunkSize) {
      logger.info(`Sending batch ${messageChunkCount}/${totalMessageChunks} for ${kafkaTopic} topic`);
      await sendChunk(messages.slice(i, i + chunkSize));
      messageChunkCount++;
    }
  } catch (error) {
    logger.error(`Error inside sendMessagesInChunksToKafka - ${error}`);
    throw error;
  }
};

const sendChunk = async (messageChunk) => {
  try {
    await producer.send({
      topic: kafkaTopic,
      messages: messageChunk,
    });
  } catch (error) {
    logger.error(`Error at sendChunk - ${error}`);
    throw error;
  }
};

const publishMessagesToKafka = async (messages) => {
  try {
    producer = createKafkaProducer();
    await producer.connect();

    // send messages in chunks to Kafka to handle load
    await sendMessagesInChunksToKafka(messages, MESSAGE_CHUNK_SIZE);

    await producer.disconnect();
  } catch (error) {
    logger.error(`Error at publishMessagesToKafka - ${error}`);
    throw error;
  }
};

module.exports = { sendMessagesInChunksToKafka, publishMessagesToKafka, kafkaTopic };
