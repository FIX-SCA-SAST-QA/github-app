const { EntitySchema } = require("typeorm");


const TriggerBy = Object.freeze({
    PR_SCAN: "PR_Scan",
    COMMIT_SCAN: "Commit_Scan",
    GITHUB: "GITHUB",
    SCHEDULE: "SCHEDULE",
});

const Region = Object.freeze({
    US: "US",
    EU: "EU",
    FEDRAMP: "FEDRAMP",
});

module.exports = {
    TriggerBy,
    Region,

    ScanAudit: new EntitySchema({
        name: "ScanAudit",
        tableName: "scan_audit",

        columns: {
            id: { name: "id", type: "int", generated: true, primary: true, },
            scanType: { name: "scan_type", type: "varchar", length: 255, nullable: false, },
            hostName: { name: "host_name", type: "varchar", length: 255, nullable: true, },
            veracodeOrganizationId: { name: "veracode_organization_id", type: "varchar", length: 255, nullable: true, },
            veracodeUserId: { name: "veracode_user_id", type: "varchar", length: 255, nullable: true, },
            region: { name: "region", type: "enum", enum: Region, enumName: "scan_audit_region_enum", default: Region.US, nullable: false, },
            installationId: { name: "installation_id", type: "varchar", length: 100, nullable: true, },
            organization: { name: "organization", type: "varchar", length: 255, nullable: true, },
            organizationId: { name: "organization_id", type: "varchar", length: 255, nullable: true, },
            repositoryName: { name: "repository_name", type: "varchar", length: 255, nullable: true, },
            repositoryId: { name: "repository_id", type: "varchar", length: 255, nullable: true, },
            branch: { name: "branch", type: "varchar", length: 255, nullable: true, },
            commitSha: { name: "commit_sha", type: "varchar", length: 255, nullable: false, },
            workflowDispatchTime: { name: "workflow_dispatch_time", type: "timestamp", nullable: true, },
            workflowCompletedTime: { name: "workflow_completed_time", type: "timestamp", nullable: true, },
            workflowStatus: { name: "workflow_status", type: "varchar", length: 255, nullable: true, },
            workflowConclusion: { name: "workflow_conclusion", type: "varchar", length: 255, nullable: true, },
            workflowRunId: { name: "workflow_run_id", type: "varchar", length: 100, nullable: true, },
            workflowTriggerType: { name: "workflow_trigger_type", type: "enum", enum: TriggerBy, enumName: "scan_audit_workflow_trigger_type_enum", default: TriggerBy.GITHUB, nullable: true, },
            checkRunId: { name: "check_run_id", type: "varchar", length: 100, nullable: true, },
            failureReason: { name: "failure_reason", type: "text", nullable: true, },
            createdDate: { name: "created_date", type: "timestamp", createDate: true, },
            updatedDate: { name: "updated_date", type: "timestamp", updateDate: true, },
        },

        indices: [
            {
                name: "IDX_scan_audit_commit_sha",
                columns: ["commitSha"],
            },
            {
                name: "IDX_scan_audit_repository_id",
                columns: ["repositoryId"],
            },
            {
                name: "IDX_scan_audit_organization_id",
                columns: ["organizationId"],
            },
            {
                name: "IDX_scan_audit_host_name",
                columns: ["hostName"],
            },
            {
                name: "UQ_scan_audit_commit_sha_scan_type",
                columns: ["commitSha", "scanType"],
                unique: true,
            },
        ],
    }),
};