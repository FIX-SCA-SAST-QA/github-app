#!/bin/bash

# Wait for LocalStack to be ready
echo "Waiting for LocalStack to be ready..."
sleep 5

# Create S3 bucket
AWS_S3_BUCKET_NAME=test-bucket-name
echo "Creating S3 bucket: ${AWS_S3_BUCKET_NAME}"
awslocal s3 mb s3://${AWS_S3_BUCKET_NAME} --region us-east-1

# Create SQS queue
AWS_SQS_QUEUE_NAME=test-queue-name
echo "Creating SQS queue: ${AWS_SQS_QUEUE_NAME}"
awslocal sqs create-queue --queue-name ${AWS_SQS_QUEUE_NAME} --region us-east-1

echo "LocalStack initialization complete!"
echo "S3 endpoint: http://localhost:4566"
echo "SQS endpoint: http://localhost:4566"
