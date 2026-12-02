# Docker Compose Setup for Local Development

This setup provides local instances of PostgreSQL, MongoDB, and LocalStack (for AWS S3 and SQS) for development.

## Quick Start

1. **Configure environment variables:**
   ```bash
   cp .env.docker-compose .env
   # Edit .env with your GitHub App credentials and other creds
   ```

2. **Start all services:**
   ```bash
   docker-compose up -d
   ```

3. **Verify services are running:**
   ```bash
   docker-compose ps
   ```

4. **Check logs:**
   ```bash
   docker-compose logs -f
   ```

5. **Stop all services:**
   ```bash
   docker-compose down
   ```

## Services

### PostgreSQL
- **Host:** localhost:5432
- **Database:** veracode_github_app
- **User:** postgres
- **Password:** password
- **Data persisted in:** postgres_data volume

### MongoDB
- **Host:** localhost:27017
- **Database:** scm_application
- **Data persisted in:** mongo_data volume

### LocalStack (AWS Services)
- **Endpoint:** http://localhost:4566
- **Services:** S3, SQS
- **Region:** us-east-1
- **S3 Bucket:** veracode-workflow-logs (auto-created)
- **SQS Queue:** workflow-job-logs (auto-created)

## Using LocalStack with Your Application

Your application needs these environment variables to connect to LocalStack:

```bash
AWS_ENDPOINT_URL=http://localhost:4566
AWS_ACCESS_KEY_ID=test
AWS_SECRET_ACCESS_KEY=test
AWS_REGION=us-east-1
```

## AWS CLI with LocalStack

Install awslocal for easier LocalStack interaction:
```bash
pip install awscli-local
```

Example commands:
```bash
# List S3 buckets
awslocal s3 ls

# List SQS queues
awslocal sqs list-queues

# Upload file to S3
awslocal s3 cp file.txt s3://veracode-workflow-logs/

# Send message to SQS
awslocal sqs send-message --queue-url http://localhost:4566/000000000000/workflow-job-logs --message-body "test"
```

## Troubleshooting

### PostgreSQL connection refused
```bash
# Check if container is running
docker-compose ps postgres

# Check logs
docker-compose logs postgres
```

### MongoDB connection issues
```bash
# Check if container is healthy
docker-compose ps mongodb

# Check logs
docker-compose logs mongodb
```

### LocalStack S3/SQS not working
```bash
# Verify initialization completed
docker-compose logs localstack

# Manually recreate resources
docker-compose exec localstack bash
awslocal s3 mb s3://veracode-workflow-logs
awslocal sqs create-queue --queue-name workflow-job-logs
```

### Clean slate (remove all data)
```bash
docker-compose down -v
docker-compose up -d
```

## Data Persistence

All data is stored in Docker volumes:
- `postgres_data` - PostgreSQL database files
- `mongo_data` - MongoDB database files
- `localstack_data` - LocalStack state

To remove all data:
```bash
docker-compose down -v
```
