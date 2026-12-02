const { EntitySchema } = require("typeorm");

module.exports = new EntitySchema({
    name: "FixRequests",
    tableName: "fix_requests",
    columns: {
        correlation_id: {
            type: "varchar",
            length: 255,
            primary: true,
            comment: "UUID for dispatch correlation (primary key for exact workflow matching)"
        },
        installation_id: {
            type: "varchar",
            length: 100,
            nullable: true,
            comment: "GitHub App installation ID for this repository"
        },
        repository: {
            type: "varchar",
            length: 255,
            nullable: true,
            comment: "Repository in format owner/repo"
        },
        ref_name: {
            type: "varchar",
            length: 255,
            nullable: true,
            comment: "Git branch/ref name where PR originated"
        },
        issue_number: {
            type: "varchar",
            length: 100,
            nullable: true,
            comment: "GitHub issue or PR number for callback"
        },
        api_url: {
            type: "varchar",
            length: 512,
            nullable: true,
            comment: "GitHub API URL (https://api.github.com for cloud, custom domain for enterprise)"
        },
        host: {
            type: "varchar",
            length: 255,
            nullable: true,
            comment: "GitHub host (github.com or enterprise domain)"
        },
        processed: {
            type: "boolean",
            default: false,
            nullable: true,
            comment: "Replay attack prevention: marks callback as processed"
        },
        created_date: {
            type: "timestamp",
            createDate: true,
            nullable: true,
            comment: "When this fix request was created"
        },
        completed_date: {
            type: "timestamp",
            nullable: true,
            comment: "When this fix request was marked as processed"
        },
        ttl: {
            type: "timestamp",
            nullable: false,
            comment: "Expiration timestamp (records deleted 7 days after creation)"
        }
    },
    indices: [
        {
            name: "idx_fix_requests_ttl_processed",
            columns: ["ttl", "processed"]
        }
    ]
});
