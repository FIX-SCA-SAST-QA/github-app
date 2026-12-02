const { EntitySchema } = require("typeorm");
const { AppStatus, Status, LinkStatus } = require("../constant");

module.exports = new EntitySchema({
    name: "Organization",
    tableName: "organization",

    columns: {
        id: { type: "int", generated: true, primary: true },

        hostId: { type: "int" },

        installationId: { type: "varchar", length: 100, unique: true },

        organizationId: { type: "varchar", length: 100 },

        name: { type: "varchar", length: 255, nullable: true },
        path: { type: "varchar", length: 255, nullable: true },

        veracodeWorkflowRepoId: { type: "varchar", length: 100, nullable: true },
        appInstallationId: { type: "int", nullable: true },

        appStatus: {
            type: "enum",
            enum: AppStatus,
            default: AppStatus.NotInstalled,
        },

         linkStatus: {
            type: "enum",
            enum: LinkStatus,
            default: LinkStatus.NotLinked,
        },

        reason: { type: "text", nullable: true },

        veracodeOrganizationId: { type: "varchar", length: 100, nullable: true },
        veracodeUserId: { type: "varchar", length: 100, nullable: true },

        status: { type: "enum", enum: Status, default: Status.Active },

        created_date: { type: "timestamp", createDate: true },
        updated_date: { type: "timestamp", updateDate: true },
    },

    indices: [
        { columns: ["hostId"] },
        { columns: ["organizationId"] },
        { columns: ["installationId"] },
    ],

    relations: {
        host: {
            type: "many-to-one",
            target: "Host",
            joinColumn: { name: "hostId" },
            inverseSide: "organizations",
            onDelete: "CASCADE",
        },

        secret: {
            type: "one-to-one",
            target: "Secret",
            inverseSide: "organization",
            cascade: true,
        },
    },
});