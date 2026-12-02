const logger = require('./utils/logging')
const { connectDatabase, disconnectDatabase, AppDataSource } = require("./db");
const Scans = require('./entities/scans.entity');
const { monthNames } = require('./constant');
const { convertToCSV, uploadToS3, streamScansToCSV } = require('./utils/analytics-utils');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

// Main execution - runs immediately when script is called
(async () => {
    const jobStartTime = Date.now();
    const jobStartDate = new Date().toISOString();
    const region = process.env.AWS_REGION || 'us-east-1';
    let dbConnected = false;
    
    try {
        logger.info('========================================');
        logger.info('Analytics Cron Job Starting', {
            startTime: jobStartDate,
            processId: process.pid,
            nodeVersion: process.version
        });

        // Database Connection Phase
        logger.info('Initiating database connection...');
        const dbConnectStart = Date.now();
        
        await connectDatabase();
        dbConnected = true;
        
        const dbConnectDuration = Date.now() - dbConnectStart;
        logger.info('Database connection established successfully', {
            duration: `${dbConnectDuration}ms`,
            timestamp: new Date().toISOString()
        });

        // Analytics Processing Phase
        logger.info('Starting analytics data processing...');
        const analyticsStart = Date.now();
        
        // Get the scans repository
        const scansRepository = AppDataSource.getRepository(Scans);
        
        // Calculate date range from 1st day of current month until today
        const now = new Date();
        const firstDayOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
        firstDayOfMonth.setHours(0, 0, 0, 0); // Start of day
        
        logger.info('Querying scan records from database for current month...', {
            dateRange: {
                from: firstDayOfMonth.toISOString(),
                to: now.toISOString()
            }
        });
        
        const scansCount = await scansRepository
            .createQueryBuilder("scan")
            .where("scan.created_date >= :startDate", { startDate: firstDayOfMonth })
            .andWhere("scan.created_date <= :endDate", { endDate: now })
            .getCount();

        logger.info(`Total scan records for current month: ${scansCount}`);
        
        // Get aggregated data by organization and repository
        logger.info('Querying aggregated scan statistics by organization and repository...');
        const aggregatedStats = await scansRepository
            .createQueryBuilder("scan")
            .select([
                "scan.organization_name as organization_name",
                "scan.repository_name as repository_name", 
                "scan.scan_type as scan_type",
                "COUNT(*) as scan_count"
            ])
            .where("scan.created_date >= :startDate", { startDate: firstDayOfMonth })
            .andWhere("scan.created_date <= :endDate", { endDate: now })
            .groupBy("scan.organization_name, scan.repository_name, scan.scan_type")
            .orderBy("scan.organization_name", "ASC")
            .addOrderBy("scan.repository_name", "ASC")
            .addOrderBy("scan.scan_type", "ASC")
            .getRawMany();
            
        logger.info(`Retrieved ${aggregatedStats.length} aggregated statistics records`);

        if (scansCount === 0) {
            logger.warn('No scan records found in database');
        } else {
            // Stream detailed records to CSV to avoid loading all into memory
            logger.info('Converting detailed scan records to CSV format (streaming)...');
            const detailedCsvData = await streamScansToCSV(scansRepository, firstDayOfMonth, now);

            // Convert aggregated stats to CSV
            logger.info('Converting aggregated statistics to CSV format...');
            const aggregatedCsvData = convertToCSV(aggregatedStats);
            
            // Generate filenames
            const year = now.getFullYear();
            const monthAbbr = monthNames[now.getMonth()];
            const detailedFileName = `scans-detailed-${year}-${monthAbbr}.csv`;
            const aggregatedFileName = `scans-summary-${year}-${monthAbbr}.csv`;
            
            const tempDir = path.join(__dirname, '..', 'temp');
            const detailedFilePath = path.join(tempDir, detailedFileName);
            const aggregatedFilePath = path.join(tempDir, aggregatedFileName);
            
            // Ensure temp directory exists
            if (!fs.existsSync(tempDir)) {
                fs.mkdirSync(tempDir, { recursive: true });
            }
            
            // Write both CSV files
            logger.info('Writing CSV files to temporary directory...', {
                detailedFile: detailedFilePath,
                aggregatedFile: aggregatedFilePath
            });
            fs.writeFileSync(detailedFilePath, detailedCsvData, 'utf8');
            fs.writeFileSync(aggregatedFilePath, aggregatedCsvData, 'utf8');
            
            // Upload files to S3
            try {
                const bucketName = process.env.AWS_S3_ANALYTICS_BUCKET_NAME || 'repo-tools-analytics-exports';
                const detailedS3Key = `${year}/${monthAbbr}/${detailedFileName}`;
                const aggregatedS3Key = `${year}/${monthAbbr}/${aggregatedFileName}`;
                
                logger.info('Uploading monthly CSV files to S3...', {
                    bucket: bucketName,
                    detailedKey: detailedS3Key,
                    aggregatedKey: aggregatedS3Key,
                    month: `${year}-${monthAbbr}`,
                    region: region
                });
                
                // Upload detailed file
                await uploadToS3(detailedFilePath, bucketName, detailedS3Key);
                logger.info('Detailed scan records uploaded to S3 successfully');
                
                // Upload aggregated file
                await uploadToS3(aggregatedFilePath, bucketName, aggregatedS3Key);
                logger.info('Aggregated statistics uploaded to S3 successfully');
                
                logger.info('Analytics export completed successfully with S3 upload', {
                    detailedRecordCount: scansCount,
                    aggregatedRecordCount: aggregatedStats.length,
                    detailedFile: detailedFileName,
                    aggregatedFile: aggregatedFileName,
                    s3DetailedLocation: `s3://${bucketName}/${detailedS3Key}`,
                    s3AggregatedLocation: `s3://${bucketName}/${aggregatedS3Key}`
                });
            } catch (s3Error) {
                logger.error('S3 upload failed, but continuing with local analytics processing', {
                    error: s3Error.message,
                    errorCode: s3Error.name || s3Error.code,
                    bucket: process.env.AWS_S3_ANALYTICS_BUCKET_NAME || 'repo-tools-analytics-exports',
                    region: region
                });
                
                // Provide specific guidance for common S3 errors
                if (s3Error.name === 'PermanentRedirect' || s3Error.message.includes('endpoint')) {
                    logger.warn('S3 bucket appears to be in a different region. Check AWS_REGION environment variable.', {
                        currentRegion: region,
                        suggestion: 'Set AWS_REGION to the correct bucket region'
                    });
                }
                
                logger.info('Analytics export completed successfully (local files only - S3 upload failed)', {
                    detailedRecordCount: scansCount,
                    aggregatedRecordCount: aggregatedStats.length,
                    detailedFile: detailedFileName,
                    aggregatedFile: aggregatedFileName,
                    detailedLocalPath: detailedFilePath,
                    aggregatedLocalPath: aggregatedFilePath
                });
            }
            
            // Clean up temporary files
            const filesToCleanup = [detailedFilePath, aggregatedFilePath];
            filesToCleanup.forEach(filePath => {
                try {
                    fs.unlinkSync(filePath);
                    logger.info('Temporary file cleaned up successfully', {
                        filePath: filePath
                    });
                } catch (cleanupError) {
                    logger.warn('Failed to clean up temporary file', {
                        filePath: filePath,
                        error: cleanupError.message
                    });
                }
            });
        }
        
        const analyticsDuration = Date.now() - analyticsStart;
        logger.info('Analytics processing completed', {
            duration: `${analyticsDuration}ms`,
            timestamp: new Date().toISOString()
        });

        // Job Completion
        const totalDuration = Date.now() - jobStartTime;
        logger.info('Analytics Cron Job completed successfully', {
            totalDuration: `${totalDuration}ms`,
            dbConnectionTime: `${dbConnectDuration}ms`,
            analyticsProcessingTime: `${analyticsDuration}ms`,
            endTime: new Date().toISOString()
        });
        logger.info('========================================');

    } catch(error) {
        const totalDuration = Date.now() - jobStartTime;
        logger.error('Analytics Cron Job failed', {
            error: error.message,
            stack: error.stack,
            duration: `${totalDuration}ms`,
            timestamp: new Date().toISOString(),
            dbConnected: dbConnected
        });
        
        // Log specific error context
        if (error.code) {
            logger.error('Error details', {
                errorCode: error.code,
                errorName: error.name,
                sqlState: error.sqlState || 'N/A'
            });
        }
        
        process.exitCode = 1;
    } finally {
        if (dbConnected) {
            logger.info('Closing database connection...');
            const disconnectStart = Date.now();
            
            try {
                await disconnectDatabase();
                const disconnectDuration = Date.now() - disconnectStart;
                logger.info('Database connection closed successfully', {
                    duration: `${disconnectDuration}ms`
                });
            } catch (disconnectError) {
                logger.error('Failed to close database connection', {
                    error: disconnectError.message,
                    stack: disconnectError.stack
                });
            }
        }
        
        const finalDuration = Date.now() - jobStartTime;
        logger.info('Analytics Cron Job process ending', {
            totalExecutionTime: `${finalDuration}ms`,
            exitCode: process.exitCode || 0,
            timestamp: new Date().toISOString()
        });
        
        process.exit(process.exitCode || 0);
    }
})();