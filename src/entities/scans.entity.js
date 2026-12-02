const { EntitySchema } = require("typeorm");
const { AppStatus, Status} = require("../constant");

module.exports = new EntitySchema({
    name: "Scans",
    tableName: "scans",
    columns: {
        id: { type: "int", generated: true, primary: true },
        scan_type: { type: "varchar", length: 100 },
        workflow_dispatch_time: { type: "timestamp", nullable: true },
        workflow_completed_time: { type: "timestamp", nullable: true },
        workflow_status: { type: "varchar", length: 50, nullable: true},
        workflow_run_id: { type: "varchar", length: 100, nullable: true},
        repository_name: { type: "varchar", length: 255, nullable: true},
        branch: { type: "varchar", length: 255, nullable: true},
        organization_name: { type: "varchar", length: 255, nullable: true},
        is_custom_workflow: { type: "boolean", nullable: true},
        sha: { type: "varchar", length: 255, nullable: true},
        host: { type: "varchar", length: 255, nullable: true},
        check_run_id: { type: "varchar", length: 100, nullable: true},
        app_profile: { type: "varchar", length: 255, nullable: true},
        veracode_policy: { type: "varchar", length: 255, nullable: true},
        created_date: { type: "timestamp", createDate: true },
        updated_date: { type: "timestamp", updateDate: true },
    }
});