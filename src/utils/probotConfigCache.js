const NodeCache = require("node-cache");
const appConfig = require("../app-config");

// Create cache with 10-minute TTL (600 seconds)
const probotConfigCache = new NodeCache(
    {
            stdTTL: appConfig().cacheKeyExpiration, //Key will remain in memory for exactly 12 hours
            checkperiod: appConfig().cacheCleanForExpiredKeys
    }); //will automatically run a cleanup every 120 seconds (2 minutes).

module.exports = probotConfigCache;