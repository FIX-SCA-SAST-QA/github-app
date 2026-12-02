const { sqsClient} = require('../utils/awsConfig');
const { SendMessageCommand, GetQueueUrlCommand } = require('@aws-sdk/client-sqs');
const logger = require("../utils/logging");

/**
 * Sends a message to the specified SQS queue.
 * @param {string} queueName - The name of the SQS queue.
 * @param {string} messageBody - The body of the message to send.
 * @returns {Promise<object>} - The response from SQS.
 */
const sendMessageToSqs = async (queueName, messageBody) => {
    const queueUrl = await getQueueUrl(queueName);
    const params = {
        QueueUrl: queueUrl,
        MessageBody: messageBody,
    };
    try {
        const command = new SendMessageCommand(params);
        return await sqsClient.send(command);
    } catch (error) {
        logger.error(`Error sending message to SQS | Error: ${error}`);
        throw error;
    }
};

async function getQueueUrl(queueName) {
    try {
        const getQueueUrlCommand = new GetQueueUrlCommand({
            QueueName: queueName
        });
        const data = await sqsClient.send(getQueueUrlCommand);
        return data.QueueUrl;
    } catch (err) {
        logger.error(`Error fetching Queue URL | Error: ${err}`);
        throw err;
    }
}

module.exports = {
    sendMessageToSqs,
};