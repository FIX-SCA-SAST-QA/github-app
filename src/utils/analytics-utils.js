const logger = require('./logging');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const fs = require('fs');
require('dotenv').config();

// Initialize S3 client with region
const region = process.env.AWS_REGION || 'us-east-1';
const s3Client = new S3Client({
    region: region
});

// Helper function to convert JSON to CSV
function convertToCSV(data) {
    if (!data || data.length === 0) {
        return '';
    }
    
    const headers = Object.keys(data[0]);
    const csvHeaders = headers.join(',');
    
    const csvRows = data.map(row => {
        return headers.map(header => {
            const value = row[header];
            // Handle null/undefined values and escape commas and quotes
            if (value === null || value === undefined) {
                return '';
            }
            
            // Format Date objects in a readable format (YYYY-MM-DD HH:MM:SS UTC)
            let stringValue;
            if (value instanceof Date) {
                stringValue = value.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
            } else {
                stringValue = String(value);
            }
            
            // Escape quotes and wrap in quotes if contains comma or quote
            if (stringValue.includes(',') || stringValue.includes('"') || stringValue.includes('\n')) {
                return `"${stringValue.replace(/"/g, '""')}"`;
            }
            return stringValue;
        }).join(',');
    });
    
    return [csvHeaders, ...csvRows].join('\n');
}

// Helper function to upload file to S3
async function uploadToS3(filePath, bucketName, s3Key) {
    try {
        const fileStream = fs.createReadStream(filePath);
        const uploadCommand = new PutObjectCommand({
            Bucket: bucketName,
            Key: s3Key,
            Body: fileStream,
            ContentType: 'text/csv'
        });
        
        const result = await s3Client.send(uploadCommand);
        logger.info('File uploaded successfully to S3', {
            bucket: bucketName,
            key: s3Key,
            etag: result.ETag
        });
        return result;
    } catch (error) {
        logger.error('Failed to upload file to S3', {
            bucket: bucketName,
            key: s3Key,
            error: error.message,
            stack: error.stack
        });
        throw error;
    }
}

// Stream scan records to CSV without loading all into memory
async function streamScansToCSV(scansRepository, startDate, endDate) {
    const BATCH_SIZE = 1000;
    let offset = 0;
    let headers = null;
    const csvLines = [];

    try {
        while (true) {
            const batch = await scansRepository
                .createQueryBuilder("scan")
                .where("scan.created_date >= :startDate", { startDate: startDate })
                .andWhere("scan.created_date <= :endDate", { endDate: endDate })
                .orderBy("scan.created_date", "DESC")
                .skip(offset)
                .take(BATCH_SIZE)
                .getMany();

            if (batch.length === 0) break;

            // Extract headers from first batch
            if (headers === null && batch.length > 0) {
                headers = Object.keys(batch[0]);
                csvLines.push(headers.join(','));
            }

            // Convert batch to CSV rows
            for (const row of batch) {
                const csvRow = headers.map(header => {
                    const value = row[header];
                    if (value === null || value === undefined) {
                        return '';
                    }
                    let stringValue;
                    if (value instanceof Date) {
                        stringValue = value.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
                    } else {
                        stringValue = String(value);
                    }
                    if (stringValue.includes(',') || stringValue.includes('"') || stringValue.includes('\n')) {
                        return `"${stringValue.replace(/"/g, '""')}"`;
                    }
                    return stringValue;
                }).join(',');
                csvLines.push(csvRow);
            }

            offset += BATCH_SIZE;

            // Force garbage collection of batch
            batch.length = 0;
        }

        return csvLines.join('\n');
    } catch (error) {
        logger.error('Error streaming scans to CSV', {
            error: error.message,
            stack: error.stack
        });
        throw error;
    }
}

module.exports = {
    convertToCSV,
    uploadToS3,
    streamScansToCSV
};