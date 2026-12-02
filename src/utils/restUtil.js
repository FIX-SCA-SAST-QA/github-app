const axios = require('axios');
const logger = require("../utils/logging")

class RestUtil {
    static async request(url, method = 'GET', body = null, headers = {}) {
        try {
            const config = {
                url,
                method,
                headers: {
                    'Content-Type': 'application/json',
                    ...headers,
                },
                data: body || undefined,
            };

            logger.info(`Making ${method} request to ${url}`);
            const apiResponse = await axios(config);
            const response = {
                status: apiResponse?.status,
                data: apiResponse?.data,
                headers: apiResponse?.headers
            };

            logger.info(`Request to ${url} completed with status ${apiResponse?.status}`);
            return response;
        } catch (error) {
            logger.error(`Error in API request: ${error.message}`);

            if (error.response) {
                return {
                    status: error.response.status,
                    data: error.response.data,
                    error: error.message,
                };
            }

            return {
                status: 500,
                data: null,
                message: `Error while processing request.`,
                error: error.message,
            };
        }
    }

    static async get(url, headers = {}) {
        return this.request(url, 'GET', null, headers);
    }

    static async post(url, body, headers = {}) {
        return this.request(url, 'POST', body, headers);
    }

    static async put(url, body, headers = {}) {
        return this.request(url, 'PUT', body, headers);
    }

    static async delete(url, headers = {}) {
        return this.request(url, 'DELETE', null, headers);
    }
}

module.exports = RestUtil;
