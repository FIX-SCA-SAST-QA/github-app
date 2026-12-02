const { EntitySchema } = require("typeorm");
const { Status } = require("../constant");

module.exports = new EntitySchema({
    name: "ProbotApp",
    tableName: "probotapp",

    columns: {
        id: { type: "int", generated: true, primary: true },

        hostId: { type: "int", unique: true },

        owner: { type: "varchar" },
        appId: { type: "int" },
        name: { type: "varchar" },
        slug: { type: "varchar" },

        privateKey: { type: "text" },
        webhookSecret: { type: "text", nullable: true },
        clientSecret: { type: "varchar", nullable: true },

        permissions: { type: "jsonb" },
        events: { type: "jsonb" },

        status: { type: "enum", enum: Status, default: Status.Active },

        created_date: { type: "timestamp", createDate: true },
        updated_date: { type: "timestamp", updateDate: true },
    },

    relations: {
        host: {
            type: "one-to-one",
            target: "Host",
            joinColumn: { name: "hostId" },
            inverseSide: "probotapp",
            onDelete: "CASCADE",
        },
    },
});