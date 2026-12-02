#!/bin/sh

# Exit on error
set -e

# The first argument selects a one-shot cron job; with no argument the server starts
case "$1" in
  analytics-cron-job)
    echo "Running analytics cron job..."
    exec node src/analytics-cron-job.js
    ;;
  fix-request-cleanup-cron-job)
    echo "Running fix request cleanup cron job..."
    exec node src/fix-request-cleanup-cron-job.js
    ;;
  *)
    echo "Starting backend server..."
    exec npm start
    ;;
esac
