const {EntitySchema} = require("typeorm");
const {Status} = require("../constant");

module.exports = new EntitySchema({
    name: "Host",
    tableName: "host",

    columns: {
        id: {type: "int", generated: true, primary: true},

        name: {type: "varchar", length: 100}, // github.com or GHES hostname

        type: {type: "varchar", length: 20, default: 'ghes'}, // cloud | ghes

        region: {type: "varchar", length: 50},
        veracodeOrganizationId: {type: "varchar", length: 100, nullable: true},
        veracodeUserId: {type: "varchar", length: 100, nullable: true},

        version: {type: "varchar", length: 100, nullable: true},
        apiUrl: {type: "text", nullable: true},

        status: {type: "enum", enum: Status, default: Status.Active},

        created_date: {type: "timestamp", createDate: true},
        updated_date: {type: "timestamp", updateDate: true},
    },

    relations: {
        organizations: {
            type: "one-to-many",
            target: "Organization",
            inverseSide: "host",
            cascade: true,
        },

        probotapp: {
            type: "one-to-one",
            target: "ProbotApp",
            inverseSide: "host",
            cascade: true,
        },
    },
});