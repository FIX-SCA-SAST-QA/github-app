# Analytics Data Access Guide

This document explains how to access and use the analytics data exported by the Veracode GitHub App analytics cron job.

## Overview

The analytics cron job automatically exports scan data to Amazon S3 in CSV format on a daily basis. The data includes detailed scan records and aggregated statistics that can be used for reporting and analysis. Each daily run replaces the existing files with updated data.

## Data Export Details

### Export Schedule
- **Frequency**: Daily (via cron job)
- **Data Range**: From the 1st day of the current month until the export date
- **File Format**: CSV (Comma Separated Values)
- **File Updates**: Files are replaced daily with the most current data

### File Types
The system exports two types of analytics files:

1. **Detailed Scan Records** (`scans-detailed-{YEAR}-{MONTH}.csv`)
   - Contains individual scan records with full details
   - Includes all fields from the scans database table
   - One row per scan execution

2. **Aggregated Summary** (`scans-summary-{YEAR}-{MONTH}.csv`)
   - Contains aggregated statistics grouped by organization, repository, and scan type
   - Includes scan counts for analysis
   - Useful for high-level reporting and dashboards

## S3 Bucket Access

### Bucket Configuration
- **AWS Account**: `veracode-platform-nonprod`
- **Default Bucket Name**: `repo-tools-analytics-exports`
- **Configurable via**: `AWS_S3_ANALYTICS_BUCKET_NAME` environment variable
- **Default Region**: `us-east-1`
- **Configurable via**: `AWS_REGION` environment variable

### File Structure
Files are organized in the S3 bucket using the following hierarchy:

```
s3://repo-tools-analytics-exports/
├── 2024/
│   ├── Jan/
│   │   ├── scans-detailed-2024-Jan.csv
│   │   └── scans-summary-2024-Jan.csv
│   ├── Feb/
│   │   ├── scans-detailed-2024-Feb.csv
│   │   └── scans-summary-2024-Feb.csv
│   └── ...
├── 2025/
│   ├── Jan/
│   │   ├── scans-detailed-2025-Jan.csv
│   │   └── scans-summary-2025-Jan.csv
│   └── ...
```

**Note**: Files are updated daily, so you will always see the most current data for each month when accessing the bucket.

## Prerequisites for Access

### AWS Account Access
You need access to the **veracode-platform-nonprod** AWS account through the AWS Management Console:

1. **Login to AWS Console**: Use your Veracode credentials to log into the AWS Management Console for the veracode-platform-nonprod account
2. **S3 Access**: Ensure you have read permissions for the `repo-tools-analytics-exports` S3 bucket
3. **Browser Access**: All data access is performed through the web browser interface

### Required Permissions
Your AWS user should have S3 read permissions for the analytics bucket. If you cannot access the bucket, contact your AWS administrator to request the necessary permissions.

## How to Access the Data

### AWS Management Console (Browser Access)
1. **Login to AWS Console**:
   - Navigate to the AWS Management Console for the **veracode-platform-nonprod** account
   - Use your Veracode credentials to log in

2. **Access S3 Service**:
   - In the AWS Console, search for "S3" in the services menu
   - Click on "S3" to open the S3 dashboard

3. **Navigate to Analytics Bucket**:
   - Search for and select the `repo-tools-analytics-exports` bucket
   - Browse the folder structure: Year → Month (e.g., 2024 → Jan)

4. **Download Files**:
   - Click on the desired CSV file(s) to select them
   - Use the "Download" button to save files to your local machine
   - Files available:
     - `scans-detailed-{YEAR}-{MONTH}.csv` - Individual scan records
     - `scans-summary-{YEAR}-{MONTH}.csv` - Aggregated statistics

5. **Preview Data** (Optional):
   - Click on a file name to preview its contents in the browser
   - This allows you to examine the data structure before downloading

### File Naming Convention
- **Detailed Records**: `scans-detailed-2024-Jan.csv`
- **Summary Data**: `scans-summary-2024-Jan.csv`
- **Update Schedule**: Files are refreshed daily with the latest data

**Note**: Always download the most recent version as files are updated daily with new scan data.

## Data Schema

### Detailed Scan Records Fields
- `id`: Unique scan identifier
- `scan_type`: Type of scan performed
- `workflow_dispatch_time`: When the workflow was triggered (YYYY-MM-DD HH:MM:SS UTC)
- `workflow_completed_time`: When the workflow finished (YYYY-MM-DD HH:MM:SS UTC)
- `workflow_status`: Final status of the workflow
- `workflow_run_id`: GitHub workflow run ID
- `repository_name`: Name of the scanned repository
- `branch`: Git branch that was scanned
- `organization_name`: GitHub organization name
- `is_custom_workflow`: Boolean indicating if custom workflow was used
- `sha`: Git commit SHA
- `host`: Host information
- `check_run_id`: GitHub check run ID
- `app_profile`: Veracode application profile
- `veracode_policy`: Veracode policy used
- `created_date`: Record creation timestamp (YYYY-MM-DD HH:MM:SS UTC)
- `updated_date`: Record last update timestamp (YYYY-MM-DD HH:MM:SS UTC)

### Aggregated Summary Fields
- `organization_name`: GitHub organization name
- `repository_name`: Repository name
- `scan_type`: Type of scan
- `scan_count`: Number of scans for this combination

## Data Analysis Examples

### Excel/Google Sheets
1. Download the CSV files from S3 using the AWS Console
2. Open the files in Excel or Google Sheets
3. Use pivot tables for analysis:
   - Analyze scan counts by organization
   - Track scan trends over time
   - Compare scan types across repositories
4. Create charts and dashboards for reporting
5. Apply filters to focus on specific organizations or time periods

### Tips for Analysis
- **Detailed Records**: Use for granular analysis of individual scans, workflow performance, and timeline analysis
- **Summary Data**: Use for high-level reporting, organization comparisons, and trend analysis
- **Date Fields**: All timestamps are in UTC format (YYYY-MM-DD HH:MM:SS UTC) for consistent analysis
- **Daily Updates**: Remember that files are updated daily, so download fresh copies for the most current data

## Troubleshooting

### Common Issues

1. **Access Denied Error**
   - Verify you are logged into the correct AWS account (veracode-platform-nonprod)
   - Check that you have S3 read permissions for the analytics bucket
   - Contact your AWS administrator if you cannot access the bucket

2. **Bucket Not Found**
   - Confirm you are looking for `repo-tools-analytics-exports` bucket
   - Ensure you are in the correct AWS region (us-east-1)
   - Verify the bucket name in case of environment-specific variations

3. **File Not Found or Empty Folder**
   - Verify the file naming convention and date format
   - Check if the cron job has run successfully for the requested time period
   - Look for the current month folder as files are updated daily

4. **Cannot Download Files**
   - Ensure you have sufficient browser permissions to download files
   - Try using a different browser if downloads are blocked
   - Check if your organization has download restrictions in place

5. **Empty or Missing Data**
   - Check if there were any scan records for the requested time period
   - Verify that the analytics cron job is running successfully
   - Contact the development team if data appears to be missing consistently

### Getting Help

If you encounter issues accessing the analytics data:

1. Verify your AWS console access to the veracode-platform-nonprod account
2. Check with your AWS administrator for S3 bucket permissions
3. Review the application logs for the analytics cron job (if you have access)
4. Contact the development team for assistance with data availability issues

## Security Considerations

- **Data Sensitivity**: The analytics data may contain sensitive information about repositories and organizations
- **Access Control**: Ensure proper access controls are in place for the S3 bucket
- **Encryption**: Verify that data is encrypted in transit and at rest

---

*Last Updated: 25 March 2026*

*For questions or issues, please contact the repo tools team.*