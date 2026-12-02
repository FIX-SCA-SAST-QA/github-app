const { MongoClient } = require('mongodb');
const logger = require("./logging");
require('dotenv').config();

if (!process.env.MONGO_DB_URL)
    throw new Error("Missing MONGO_DB_URL environment variable.");
const MONGO_DB_URL = process.env.MONGO_DB_URL;

if (!process.env.MONGO_DB_NAME)
    throw new Error("Missing MONGO_DB_NAME environment variable.");
const MONGO_DB_NAME = process.env.MONGO_DB_NAME;

let dbInstance = null;
const options = {
    useNewUrlParser: true,
    useUnifiedTopology: true,
    connectTimeoutMS: 10000,
    socketTimeoutMS: 45000,
};

const connectToDatabase = async () => {
    if (dbInstance) return dbInstance;

    try {
        const client = await MongoClient.connect(MONGO_DB_URL, options);
        dbInstance = client.db(MONGO_DB_NAME);
        logger.info(`Successfully connected to MongoDB`);
        return dbInstance;
    } catch (error) {
        logger.error(`Error connecting to MongoDB:: ${error}`);
        throw new Error('Database connection failed');
    }
};

module.exports = { connectToDatabase };