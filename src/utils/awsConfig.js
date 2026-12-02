const {S3Client} = require('@aws-sdk/client-s3');
const {SQSClient} = require("@aws-sdk/client-sqs");

if (!process.env.AWS_REGION)
    throw new Error("Missing environment variable AWS_REGION");
const region = process.env.AWS_REGION;

if (!process.env.AWS_S3_BUCKET_NAME)
    throw new Error("Missing environment variable AWS_S3_BUCKET_NAME");
const bucketName = process.env.AWS_S3_BUCKET_NAME;

if (!process.env.AWS_SQS_QUEUE_NAME)
    throw new Error("Missing environment variable AWS_SQS_QUEUE_NAME");
const queueName = process.env.AWS_SQS_QUEUE_NAME;


const s3Client = new S3Client({
    region: region,
});

const sqsClient = new SQSClient({
    region: region,
});

module.exports = {
    s3Client,
    sqsClient,
    bucketName,
    queueName,
    region
};