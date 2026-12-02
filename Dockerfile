FROM --platform=linux/amd64 node:lts
WORKDIR /usr/src/app
COPY package.json package-lock.json ./
COPY . .
EXPOSE 3000
ARG DOCKER_TOKEN='6-JTgGq6ALYqcTS67R0tcm86MQp1OjJtNgk.01.0z1cmosaj'

# Kafka configurations
ENV KAFKA_CLIENT_ID=repo-tools
ENV KAFKA_BROKERS=localhost:9092
ENV KAFKA_GROUP_ID=test-group
ENV KAFKA_TOPIC=test-topic

ENV MONGO_DB_URL=mongodb://host.docker.internal:27017
ENV MONGO_DB_NAME=repo_tools_ci

ENV AWS_REGION=us-east-1
ENV AWS_S3_BUCKET_NAME=test-bucket-name
ENV AWS_SQS_QUEUE_NAME=test-queue-name

RUN npm config set -- //gitlab.laputa.veracode.io/v4/packages/npm/:_authToken=${DOCKER_TOKEN}
RUN npm config set @repo-tools:registry https://gitlab.laputa.veracode.io/v4/packages/npm/
RUN npm ci
RUN npm cache clean --force
ENV LANG=en_US.UTF-8 \
    LC_ALL=en_US.UTF-8

# RUN npm run testCoverage

ENV NODE_ENV="production"

# Memory optimization: Set lower heap max for more frequent GC
# This prevents heap exhaustion during peak load by triggering GC at 75% utilization
# --max-old-space-size=1024: Heap limit (1GB instead of default 1.4GB)
# --expose-gc: Enable manual garbage collection triggering
ENV NODE_OPTIONS="--max-old-space-size=1024 --expose-gc"

RUN chmod +x entrypoint.sh
ENTRYPOINT ["/usr/src/app/entrypoint.sh"]