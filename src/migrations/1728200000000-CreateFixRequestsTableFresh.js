const { MigrationInterface } = require("typeorm");

/**
 * Create the fix_requests table, keyed on correlation_id.
 */
class CreateFixRequestsTableFresh1728200000000 {
    name = 'CreateFixRequestsTableFresh1728200000000'

    async up(queryRunner) {
        const hasTable = await queryRunner.hasTable("fix_requests");
        if (hasTable) {
            console.log("fix_requests table already exists, skipping creation");
            return;
        }

        try {
            console.log("Creating fix_requests table (fresh production deployment)...");

            // Create table with correlation_id as PK
            await queryRunner.query(`
                CREATE TABLE fix_requests (
                    correlation_id varchar(255) NOT NULL PRIMARY KEY,
                    installation_id varchar(100),
                    repository varchar(255),
                    ref_name varchar(255),
                    issue_number varchar(100),
                    api_url varchar(512),
                    host varchar(255),
                    processed boolean DEFAULT false,
                    created_date timestamp DEFAULT CURRENT_TIMESTAMP,
                    completed_date timestamp NULL,
                    ttl timestamp NOT NULL
                )
            `);
            console.log("✓ Created fix_requests table");

            // Column comments must be separate statements in PostgreSQL, and must match
            // the comments declared on FixRequests so TypeORM sees no schema drift.
            const columnComments = {
                correlation_id: 'UUID for dispatch correlation (primary key for exact workflow matching)',
                installation_id: 'GitHub App installation ID for this repository',
                repository: 'Repository in format owner/repo',
                ref_name: 'Git branch/ref name where PR originated',
                issue_number: 'GitHub issue or PR number for callback',
                api_url: 'GitHub API URL (https://api.github.com for cloud, custom domain for enterprise)',
                host: 'GitHub host (github.com or enterprise domain)',
                processed: 'Replay attack prevention: marks callback as processed',
                created_date: 'When this fix request was created',
                completed_date: 'When this fix request was marked as processed',
                ttl: 'Expiration timestamp (records deleted 7 days after creation)',
            };
            for (const [column, comment] of Object.entries(columnComments)) {
                await queryRunner.query(
                    `COMMENT ON COLUMN fix_requests.${column} IS '${comment.replace(/'/g, "''")}'`
                );
            }
            console.log("✓ Set fix_requests column comments");

            // Leading ttl serves the cleanup job's DELETE WHERE ttl < now; processed is
            // there so the index also covers lookups that filter on it
            await queryRunner.query(`
                CREATE INDEX idx_fix_requests_ttl_processed ON fix_requests(ttl, processed)
            `);
            console.log("✓ Created composite index on (ttl, processed)");

            console.log("✓ Migration CreateFixRequestsTableFresh completed successfully");
        } catch (error) {
            console.error("Migration error:", error.message);
            throw error;
        }
    }

    async down(queryRunner) {
        const hasTable = await queryRunner.hasTable("fix_requests");
        if (hasTable) {
            try {
                await queryRunner.query(`DROP TABLE IF EXISTS fix_requests`);
                console.log("✓ Dropped fix_requests table");
            } catch (error) {
                console.error("Down migration error:", error.message);
                throw error;
            }
        }
    }
}

module.exports = { CreateFixRequestsTableFresh1728200000000 }
