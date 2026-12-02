const { EntitySchema } = require("typeorm");
const { Status } = require("../constant");

module.exports = new EntitySchema({
    name: "Secret",
    tableName: "secret",

    columns: {
        id: { type: "int", generated: true, primary: true },

        veracodeApiId: { type: "text", nullable: true },
        veracodeApiKey: { type: "text", nullable: true },
        scaToken: { type: "text", nullable: true },
        accessToken: { type: "text", nullable: true },

        status: { type: "enum", enum: Status, default: Status.Active },

        created_date: { type: "timestamp", createDate: true },
        updated_date: { type: "timestamp", updateDate: true },
    },

    relations: {
        organization: {
            type: "one-to-one",
            target: "Organization",
            joinColumn: true,
            onDelete: "CASCADE",
        },
    },
});