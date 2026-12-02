const {PutObjectCommand} = require("@aws-sdk/client-s3");
const {s3Client} = require('../utils/awsConfig'); // Import the AWS S3 instance
const retry = require('retry');
const logger = require("../utils/logging");


const uploadFileToS3 = async (bucketName, wfLogs, key, host) => {
    const operation = retry.operation({
        retries: 3,
        factor: 2,
        minTimeout: 1000,
        maxTimeout: 60000,
        randomize: true
    });

    return new Promise((resolve, reject) => {
        operation.attempt(async () => {
            try {
                const uploadParams = {
                    Bucket: bucketName,
                    Key: key,
                    Body: wfLogs,
                };

                const result = await s3Client.send(new PutObjectCommand(uploadParams));
                resolve(result);
            } catch (error) {
                if (operation.retry(error)) {
                    logger.error(`Error uploading file. Retrying: ${error} for the analytics_host: ${host}`);
                } else {
                    const customError = new Error(`Failed to upload file to S3: ${error} for the analytics_host: ${host}`);
                    reject(customError);
                }
            }
        });
    });
};

module.exports = {
    uploadFileToS3,
};