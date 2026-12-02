const appConfig = require("../app-config");
const logger = require("../utils/logging");
const RestUtil = require("../utils/restUtil");
const {HttpStatusCode} = require("axios");
const {getApiPathByHostName, buildOrgResponse} = require("../utils/util");
const { AppStatus} = require("../constant");

const probotAppExist = async (hostName, jwtToken) => {
    if (!hostName || typeof hostName !== "string") {
        logger.error(`Invalid or missing hostName.`);
        return {
            status: HttpStatusCode.NotFound,
            error: "HostName is required and must be a string.",
        };
    }

    if (!jwtToken || typeof jwtToken !== "string") {
        logger.error(`Missing or invalid JWT token.`);
        return {
            status: HttpStatusCode.BadRequest,
            error: "JWT token is required and must be a string.",
        };
    }

    const url = `https://${getApiPathByHostName(hostName)}/app`;
    const headers = {
        Authorization: `Bearer ${jwtToken}`
    };

    try {
        logger.info(`Executing ${url} to verify probot app is associated with hostName: ${hostName} or not.`);
        const response = await RestUtil.get(url, headers);
        if (!response || !response.data) {
            logger.error(`No data returned from ${url}`);
            return {
                status: HttpStatusCode.NoContent, // No Content
                error: "Empty response from GitHub API.",
            };
        }

        const status = response.status;
        if (status === HttpStatusCode.Ok || (status === HttpStatusCode.Unauthorized && response?.data?.message?.includes("A JSON web token could not be decoded"))) {
            const message = status === HttpStatusCode.Ok ? `Probot app is associated with hostName: ${hostName}` : `Probot app is associated with hostName: ${hostName} but the private key is missing or has expired`;
            logger.info(message);
            return {
                status: status === HttpStatusCode.Ok ? HttpStatusCode.Ok : HttpStatusCode.Forbidden,
                message,
            };
        } else if (status === HttpStatusCode.NotFound) {
            logger.info(`Probot app is not associated with hostName: ${hostName}`);
            return {
                status,
                message: `Probot app is not associated with hostName: ${hostName}`,
            };
        } else if (status === HttpStatusCode.Unauthorized) {
            logger.warn(`Unauthorized access when checking app on hostName: ${hostName}`);
            return {
                status,
                message: "Unauthorized: Invalid or expired token.",
            };
        } else {
            logger.warn(`Unexpected status ${status} received from ${url}`);
            return {
                status,
                message: `Unexpected response status: ${status}`,
            };
        }
    } catch (error) {
        let errorMsg = `Unknown error`;
        let statusCode = HttpStatusCode.InternalServerError;

        if (error.response) {
            statusCode = error.response.status;
            errorMsg = `GitHub API responded with status ${statusCode}: ${JSON.stringify(error.response.data)}`;
        } else if (error.request) {
            errorMsg = `No response received from GitHub API for host ${hostName}`;
        } else {
            errorMsg = `Error in request setup: ${error.message}`;
        }

        logger.error(`Failed to verify app on ${hostName}: ${errorMsg}`);
        return {
            status: statusCode,
            error: errorMsg,
        };
    }
};

async function getPublicKey(hostName, token, org, repo) {
    try {
        const url = `https://${getApiPathByHostName(hostName)}/repos/${org}/${repo}/actions/secrets/public-key`;
        const headers = {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json'
        }
        const response = await RestUtil.get(url, headers);
        if (response.status === HttpStatusCode.Ok && response.data) {
            logger.info(`Public key successfully retrieved for ${org}/${repo} on ${hostName}`);
            return {
                status: response.status,
                data: response.data,
                message: `Public key successfully retrieved for ${org}/${repo}`
            };
        } else if (response.status === HttpStatusCode.Unauthorized) {
            logger.error(`Unauthorized access while retrieving public key for ${org}/${repo} on ${hostName}`);
            return {
                status: response.status,
                data: null,
                message: `Unauthorized access while retrieving public key for ${org}/${repo}`
            };
        } else if (response.status === HttpStatusCode.Forbidden) {
            logger.error(`Insufficient permissions while retrieving public key for ${org}/${repo} on ${hostName}`);
            return {
                status: response.status,
                data: null,
                message: `Insufficient permissions while adding secrets to ${org}/${repo}`
            };
        } else if (response.status === HttpStatusCode.NotFound) {
            logger.error(`Public key not found for ${org}/${repo} on ${hostName}`);
            return {
                status: response.status,
                data: null,
                message: `Public key not found for ${org}/${repo}`
            };
        } else {
            logger.error(`Unexpected response status ${response.status} for ${org}/${repo} on ${hostName}`);
            return {
                status: response.status,
                data: null,
                message: `Unexpected error: ${JSON.stringify(response.data)}`
            };
        }
    } catch (error) {
        logger.error(`Unexpected error occurred while retrieving public key: ${error.message} : ${error.stack || error.message || error}`);
        return {
            status: HttpStatusCode.InternalServerError,
            data: null,
            error: "Unexpected error occurred while retrieving public key."
        };
    }
}

async function createOrUpdateSecret(hostName, token, org, repo, encryptedValue, publicKeyId, secretName) {
    const url = `https://${getApiPathByHostName(hostName)}/repos/${org}/${repo}/actions/secrets/${secretName}`;
    const headers = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json'
    };

    const data = {
        encrypted_value: encryptedValue,
        key_id: publicKeyId
    };

    try {
        const response = await RestUtil.put(url, data, headers);
        const {status} = response;
        if (status === HttpStatusCode.Created || status === HttpStatusCode.NoContent) {
            logger.info(`Secret ${secretName} successfully uploaded to ${org}/${repo} on ${hostName}`);
            return {
                status: status,
                message: `Secret ${secretName} successfully uploaded to ${org}/${repo}`
            };
        } else if (status === HttpStatusCode.Unauthorized) {
            logger.error(`Unauthorized access while adding secret '${secretName}' to ${org}/${repo} on ${hostName}`);
            return {
                status: status,
                message: `Unauthorized access while adding secret '${secretName}' to ${org}/${repo}`
            };
        } else if (status === HttpStatusCode.Forbidden) {
            logger.error(`Insufficient permissions while adding secret '${secretName}' to ${org}/${repo} on ${hostName}`);
            return {
                status: status,
                message: `Insufficient permissions while adding secret '${secretName}' to ${org}/${repo}`
            };
        } else if (status === HttpStatusCode.NotFound) {
            logger.error(`Repository not found or inaccessible when adding secret '${secretName}' to ${org}/${repo} on ${hostName}`);
            return {
                status: status,
                message: `Repository not found or inaccessible when adding secret '${secretName}' to ${org}/${repo}`
            };
        } else {
            logger.error(`Unexpected response status ${status} while adding secret '${secretName}' to ${org}/${repo} on ${hostName}`);
            return {
                status: status,
                message: `Unexpected error: ${JSON.stringify(response.data)}`
            };
        }

    } catch (error) {
        logger.error(`Unexpected error occurred while uploading secret '${secretName}' to ${org}/${repo} on ${hostName}: ${error.stack || error.message || error}`);
        return {
            status: HttpStatusCode.InternalServerError,
            error: "Unexpected error occurred while uploading the secret."
        };
    }
}


async function createVeracodeRepo(hostName, token, orgName, repoName) {
    const url = `https://${getApiPathByHostName(hostName)}/orgs/${orgName}/repos`;
    logger.info(`Calling github ${url} api to create repo ${repoName} in organization '${orgName}' on host '${hostName}'`);
    const data = {
        name: repoName,
        private: true,
        description: appConfig().veracodeRepoDescription,
        auto_init: false,
    };

    const headers = {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
    };

    try {
        const { status, data: resData, error } = await RestUtil.post(url, data, headers);

        switch (status) {
            case HttpStatusCode.Created:
                logger.info(`Repository '${repoName}' successfully created in organization '${orgName}' on host '${hostName}'`);
                return {
                    status,
                    data: resData,
                    message: `Repository '${repoName}' successfully created.`,
                };

            case HttpStatusCode.UnprocessableEntity: {
                const exists = resData?.errors?.some(
                    (err) =>
                        (err.message && err.message.includes("name already exists")) ||
                        err.code === "already_exists"
                );
                if (exists) {
                    logger.warn(`Repository '${repoName}' already exists in organization '${orgName}' on host '${hostName}'`);
                    return {
                        status,
                        data: null,
                        message: `Repository '${repoName}' already exists in organization '${orgName}'.`,
                    };
                }
                break;
            }

            case HttpStatusCode.Unauthorized:
                logger.error(`Unauthorized access while creating repository '${repoName}' in organization '${orgName}' on host '${hostName}'`);
                return {
                    status,
                    data: null,
                    message: `Unauthorized access while creating repository '${repoName}' in organization '${orgName}'`,
                };

            case HttpStatusCode.Forbidden:
                logger.error(`Forbidden: Insufficient permissions to create repository '${repoName}' in organization '${orgName}' on host '${hostName}'`);
                return {
                    status,
                    data: null,
                    message: `Insufficient permissions to create repository '${repoName}' in organization '${orgName}'`,
                };

            case HttpStatusCode.NotFound:
                logger.error(`Organization '${orgName}' not found on host '${hostName}' while creating repository '${repoName}'`);
                return {
                    status,
                    data: null,
                    message: `Organization '${orgName}' not found on host '${hostName}' while creating repository '${repoName}'`,
                };

            default: {
                logger.error(`Unexpected error occurred while creating repository '${repoName}' in organization '${orgName}' on host '${hostName}': ${error || JSON.stringify(resData)}`);
                return {
                    status,
                    data: null,
                    error: error || `Unexpected error occurred while creating repository '${repoName}'`,
                };
            }
        }
    } catch (error) {
        logger.error(`Error while creating veracode repo under ${orgName} organization : ${error.stack || error.message || error}`);
        return {
            status: 500,
            data: null,
            error: error.message || 'Unhandled error while creating repository',
        };
    }
}

async function fetchRepoByName(hostname, token, orgName, repoName) {
    logger.info(`Calling api to fetch ${orgName}/${repoName} repo details for the hostname ${hostname}`);

    const url = `https://${getApiPathByHostName(hostname)}/repos/${orgName}/${repoName}`;
    const headers = {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
    };

    try {
        const response = await RestUtil.get(url, headers);
        const {status, data: resData, error} = response;
        if (status === HttpStatusCode.Ok) {
            logger.info(`Successfully fetched ${orgName}/${repoName} repo details using api for the hostname ${hostname}`);
            return {
                status: status,
                data: resData
            };
        } else if (status === HttpStatusCode.Unauthorized) {
            logger.error(`Unauthorized access while ${orgName}/${repoName} repo details for the hostname ${hostname}`);
            return {
                status: status,
                message: `Unauthorized access while ${orgName}/${repoName} repo details for the hostname ${hostname}`,
            };
        } else if (status === HttpStatusCode.Forbidden) {
            logger.error(`Insufficient permissions while ${orgName}/${repoName} repo details for the hostname ${hostname}`);
            return {
                status: status,
                message: `Insufficient permissions while ${orgName}/${repoName} repo details for the hostname ${hostname}`,
            };
        } else {
            logger.error(`Unexpected response status ${status} while ${orgName}/${repoName} repo details for the hostname ${hostname}`);
            return {
                status: status,
                message: response.message,
                error: response.error
            };
        }
    } catch (error) {
        logger.error(`Error while calling api to fetch ${orgName}/${repoName} repo details for the hostname ${hostname}: ${error.stack || error.message || error}`);
        return {
            status: HttpStatusCode.InternalServerError,
            error: `Error while fetching the ${orgName}/${repoName} repo details for the hostname ${hostname}`,
        };
    }
}

async function fetchOrganizations(hostname, token, page, limit) {
    logger.info(`Calling api to fetch organizations for the hostname ${hostname}`);
    const url = `https://${getApiPathByHostName(hostname)}/user/orgs?per_page=${limit}&page=${page}`;
    const headers = {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
    };
   
    try {
        const response = await RestUtil.get(url, headers);
        const {status, data: resData, error} = response;
        if (status === HttpStatusCode.Ok) {
            logger.info(`Successfully fetched ${resData?.length} organization/s using api for the hostname ${hostname}`);
            const hasNextPage = response?.headers["link"]?.includes('rel="next"');
            return {
                status: status,
                data: resData,
                hasNextPage
            };
        } else if (status === HttpStatusCode.Unauthorized) {
            logger.error(`Unauthorized access while fetching orgs for the hostname ${hostname}`);
            return {
                status: status,
                message: `Unauthorized access while fetching orgs for the hostname ${hostname}`,
            };
        } else if (status === HttpStatusCode.Forbidden) {
            logger.error(`Insufficient permissions while fetching orgs for the hostname ${hostname}`);
            return {
                status: status,
                message: `Insufficient permissions while fetching orgs for the hostname ${hostname}`,
            };
        } else {
            logger.error(`Unexpected response status ${status} while fetching orgs for the hostname ${hostname}`);
            return {
                status: status,
                message: response.message,
                error: response.error
            };
        }
    } catch (error) {
        logger.error(`Error while calling api to fetch the organizations for the hostname ${hostname}: ${error.stack || error.message || error}`);
        return {
            status: HttpStatusCode.InternalServerError,
            error: `Error while fetching the organizations for the hostname ${hostname}`,
        };
    }
}

async function fetchOrganizationById(hostname, token, id) {
    logger.info(`Calling api to fetch organization details for the hostname ${hostname} by id ${id}`);

    const url = `https://${getApiPathByHostName(hostname)}/orgs/${id}`;
    const headers = {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
    };

    try {
        const response = await RestUtil.get(url, headers);
        const {status, data: resData, error} = response;
        if (status === HttpStatusCode.Ok) {
            logger.info(`Successfully fetched organization details by ${id} organizationId using api for the hostname ${hostname}`);
            const hasNextPage = response?.headers["link"]?.includes('rel="next"');
            return {
                status: status,
                data: resData,
                hasNextPage
            };
        } else if (status === HttpStatusCode.Unauthorized) {
            logger.error(`Unauthorized access while fetching orgs for the hostname ${hostname}`);
            return {
                status: status,
                message: `Unauthorized access while fetching orgs for the hostname ${hostname}`,
            };
        } else if (status === HttpStatusCode.Forbidden) {
            logger.error(`Insufficient permissions while fetching orgs for the hostname ${hostname}`);
            return {
                status: status,
                message: `Insufficient permissions while fetching orgs for the hostname ${hostname}`,
            };
        } else {
            logger.error(`Unexpected response status ${status} while fetching orgs for the hostname ${hostname}`);
            return {
                status: status,
                message: response.message,
                error: response.error
            };
        }
    } catch (error) {
        logger.error(`Error while calling api to fetch the organizations for the hostname ${hostname}: ${error.stack || error.message || error}`);
        return {
            status: HttpStatusCode.InternalServerError,
            error: `Error while fetching the organizations for the hostname ${hostname}`,
        };
    }
}

async function fetchAppDetails(hostname, code, token) {

    logger.info(`Calling api to fetch probot app details for the hostname ${hostname}`);

    const url = `https://${getApiPathByHostName(hostname)}/app-manifests/${code}/conversions`;
    const headers = {
        Authorization: `Bearer ${token}`
    };

    try {
        const response = await RestUtil.post(url, null, headers);
        const {status, data, error} = response;

        if (status === HttpStatusCode.Created) {
            logger.info(`Successfully fetched probot app details for the hostname ${hostname}`);
            return {
                status: status,
                data: data,
            };
        } else if (status === HttpStatusCode.Unauthorized) {
            logger.error(`Unauthorized access while fetching probot app details for the hostname ${hostname}`);
            return {
                status: status,
                message: `Unauthorized access while fetching probot app details for the hostname ${hostname}`,
            };
        } else if (status === HttpStatusCode.Forbidden) {
            logger.error(`Insufficient permissions while fetching probot app details for the hostname ${hostname}`);
            return {
                status: status,
                message: `Insufficient permissions while fetching probot app details for the hostname ${hostname}`,
            };
        } else {
            logger.error(`Unexpected response status ${status} while fetching probot app details for the hostname ${hostname}`);
            return {
                status: status,
                message: response.message,
                error: response.error
            };
        }
    } catch (error) {
        logger.error(`Error while calling api to fetch the probot app details for the hostname ${hostname}: ${error.stack || error.message || error}`);
        return {
            status: HttpStatusCode.InternalServerError,
            error: `Error while fetching the probot app details for the hostname ${hostname}`,
        };
    }
}

async function fetchOrgAppInstallations(hostName, organizations, accessToken, veracodeOrganizationId, veracodeUserId, appSlug) {
    try {
        const orgInstallationChecks = await Promise.allSettled(
            organizations.map(async (org) => {
                try {
                    const installationsUrl = `https://${getApiPathByHostName(hostName)}/orgs/${org.login}/installations`;
                    const installHeaders = {
                        Authorization: `Bearer ${accessToken}`,
                        Accept: 'application/vnd.github+json'
                    };
                    const response = await RestUtil.get(installationsUrl, installHeaders);
                    if (response.status !== HttpStatusCode.Ok) {
                        logger.warn(`Unexpected response status ${response.status} for org ${org.login} on hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
                        return buildOrgResponse(org, AppStatus.Failed, `Unexpected response status ${response.status} for org ${org.login}`);
                    }

                    const installations = response.data?.installations || [];
                    const veracodeApp = installations.find(inst => inst.app_slug === appSlug);

                    if (veracodeApp) {
                        logger.info(`App ${appSlug} is installed for org: ${org.login} on hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
                        return buildOrgResponse(org, AppStatus.Installed, '', {
                            path: veracodeApp.account.html_url,
                            appInstallationId: veracodeApp.id
                        });
                    }

                    logger.info(`App ${appSlug} is not installed for org: ${org.login} on hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
                    return buildOrgResponse(org, AppStatus.NotInstalled);
                } catch (error) {
                    logger.error(`Error checking installations for org ${org.login} on hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}: ${error.message}`);
                    return buildOrgResponse(org, AppStatus.Failed, error.message);
                }
            })
        );

        const results = orgInstallationChecks.map((result, index) => {
            if (result.status === 'fulfilled') {
                return result.value;
            }
            const org = organizations[index];
            logger.error(`Failed to process organization ${org.login} on hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}: ${result.reason}`);
            return buildOrgResponse(org, AppStatus.Failed, result.reason?.message || 'Unknown error');
        });

        const installed = results.filter(org => org.appStatus === AppStatus.Installed);
        const notInstalled = results.filter(org => org.appStatus === AppStatus.NotInstalled);
        const failed = results.filter(org => org.appStatus === AppStatus.Failed);

        return {
            installed,
            notInstalled,
            failed
        };
    } catch (error) {
        logger.error(`Error while fetching app installations for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}: ${error.stack || error.message || error}`);
        return {
            installed: [],
            notInstalled: [],
            failed: []
        };
    }
}

async function fetchUserOrganizationsMembership(hostname, token, page, limit, veracodeOrganizationId, veracodeUserId) {
    const url = `https://${getApiPathByHostName(hostname)}/user/memberships/orgs?per_page=${limit}&page=${page}`;
    const headers = {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
    };

    logger.info(`Fetching user organization memberships for hostName: ${hostname}, page: ${page}, limit: ${limit}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);

    try {
        const response = await RestUtil.get(url, headers);
        const {status, data: resData, error} = response;
        if (status === HttpStatusCode.Ok) {
            logger.info(`Successfully fetched ${resData?.length} user's organization memberships for hostName: ${hostname}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            const hasNextPage = response?.headers["link"]?.includes('rel="next"');
            return {
                status: status,
                data: resData,
                hasNextPage
            };
        } else if (status === HttpStatusCode.Unauthorized) {
            logger.error(`Unauthorized access while fetching user's organization memberships for hostName: ${hostname}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status: status,
                message: `Unauthorized access while fetching user's organization memberships for the hostname ${hostname}`,
            };
        } else if (status === HttpStatusCode.Forbidden) {
            logger.error(`Insufficient permissions while fetching user's organization memberships for hostName: ${hostname}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status: status,
                message: `Insufficient permissions while fetching user's organization memberships for the hostname ${hostname}`,
            };
        } else {
            logger.error(`Unexpected response status ${status} while fetching user's organization memberships for hostName: ${hostname}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status: status,
                message: response.message,
                error: response.error
            };
        }
    } catch (error) {
        logger.error(`Error while fetching user's organization memberships for hostName: ${hostname}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}: ${error.stack || error.message || error}`);
        return {
            status: HttpStatusCode.InternalServerError,
            message: `Error while fetching user's organization memberships for the hostname ${hostname}`,
        };
    }
}

async function uninstallApp(hostName, jwtToken, installationId, veracodeOrganizationId, veracodeUserId) {
    const url = `https://${getApiPathByHostName(hostName)}/app/installations/${installationId}`;
    const headers = {
        Authorization: `Bearer ${jwtToken}`,
        Accept: 'application/vnd.github+json'
    };

    try {
        logger.info(`[uninstallApp] Executing DELETE ${url} to uninstall app for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
        const response = await RestUtil.delete(url, headers);

        const status = response.status;
        if (status === HttpStatusCode.NoContent || status === HttpStatusCode.Accepted) {
            logger.info(`[uninstallApp] App ${installationId} successfully uninstalled for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status: HttpStatusCode.Ok,
                message: `App ${installationId} successfully uninstalled for hostName: ${hostName}`,
            };
        } else if (status === HttpStatusCode.Unauthorized) {
            logger.error(`[uninstallApp] Unauthorized access when uninstalling app ${installationId} for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status: status,
                message: "Unauthorized: Invalid or expired token.",
            };
        } else if (status === HttpStatusCode.Forbidden) {
            logger.error(`[uninstallApp] Insufficient permissions while uninstalling app ${installationId} for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status: status,
                message: `Insufficient permissions while uninstalling app ${installationId} for hostName: ${hostName}`,
            };
        } else if (status === HttpStatusCode.NotFound) {
            logger.error(`[uninstallApp] App ${installationId} not found for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status: status,
                message: `App ${installationId} not found for hostName: ${hostName}`,
            };
        } else {
            logger.error(`[uninstallApp] Unexpected status ${status} received from ${url} for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status: status,
                message: `Unexpected response status: ${status}`,
            };
        }
    } catch (error) {
        logger.error(`[uninstallApp] Failed to uninstall app ${installationId} for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}: ${error.stack || error.message || error}`);
        return {
            status: HttpStatusCode.InternalServerError,
            message: `Error while uninstalling app ${installationId} for hostName: ${hostName}`,
        };
    }
}

async function deleteRepository(hostName, token, owner, repo, veracodeOrganizationId, veracodeUserId) {
    const url = `https://${getApiPathByHostName(hostName)}/repos/${owner}/${repo}`;
    const headers = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json'
    };

    try {
        logger.info(`[deleteRepository] Executing DELETE ${url} to delete repository ${owner}/${repo} for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
        const response = await RestUtil.delete(url, headers);

        const status = response.status;
        if (status === HttpStatusCode.NoContent) {
            logger.info(`[deleteRepository] Repository ${owner}/${repo} successfully deleted for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status: HttpStatusCode.Ok,
                message: `Repository ${owner}/${repo} successfully deleted for hostName: ${hostName}`,
            };
        } else if (status === HttpStatusCode.Unauthorized) {
            logger.error(`[deleteRepository] Unauthorized access when deleting repository ${owner}/${repo} for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status: status,
                message: "Unauthorized: Invalid or expired token.",
            };
        } else if (status === HttpStatusCode.Forbidden) {
            logger.error(`[deleteRepository] Insufficient permissions while deleting repository ${owner}/${repo} for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status: status,
                message: `Insufficient permissions while deleting repository ${owner}/${repo} for hostName: ${hostName}`,
            };
        } else if (status === HttpStatusCode.NotFound) {
            logger.error(`[deleteRepository] Repository ${owner}/${repo} not found for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status: status,
                message: `Repository ${owner}/${repo} not found for hostName: ${hostName}`,
            };
        } else {
            logger.error(`[deleteRepository] Unexpected status ${status} received from ${url} for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status: status,
                message: `Unexpected response status: ${status}`,
            };
        }
    } catch (error) {
        logger.error(`[deleteRepository] Failed to delete repository ${owner}/${repo} for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}: ${error.stack || error.message || error}`);
        return {
            status: HttpStatusCode.InternalServerError,
            message: `Error while deleting repository ${owner}/${repo} for hostName: ${hostName}`,
        };
    }
}

async function validatePAT(hostName, token, veracodeOrganizationId, veracodeUserId) {
    const url = `https://${getApiPathByHostName(hostName)}/user`;
    const headers = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json'
    };

    try {
        logger.info(`[validatePAT] Validating PAT for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
        const response = await RestUtil.get(url, headers);

        const status = response.status;
        if (status === HttpStatusCode.Ok) {
            const scopes = response.headers['x-oauth-scopes'] || '';
            const hasDeleteRepoScope = scopes.includes('delete_repo');

            logger.info(`[validatePAT] PAT validated successfully for user on hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}. Scopes: ${scopes}`);

            if (!hasDeleteRepoScope) {
                logger.warn(`[validatePAT] PAT missing delete_repo scope for user on hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
                return {
                    status: HttpStatusCode.Forbidden,
                    message: "PAT missing required 'delete_repo' scope."
                };
            }

            return {
                status: HttpStatusCode.Ok,
                message: `PAT is valid`
            };
        } else if (status === HttpStatusCode.Unauthorized) {
            logger.warn(`[validatePAT] Invalid or expired PAT for hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status: HttpStatusCode.Unauthorized,
                message: "Invalid or expired PAT token.",
            };
        } else if (status === HttpStatusCode.Forbidden) {
            logger.warn(`[validatePAT] Insufficient permissions for PAT on hostName: ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status: HttpStatusCode.Forbidden,
                message: "PAT has insufficient permissions.",
            };
        } else {
            logger.warn(`[validatePAT] Unexpected status ${status} received from ${url}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}`);
            return {
                status,
                message: `Unexpected response status: ${status}`,
            };
        }
    } catch (error) {
        logger.error(`[validatePAT] Failed to validate PAT for ${hostName}, veracodeOrganizationId: ${veracodeOrganizationId}, veracodeUserId: ${veracodeUserId}: ${error.stack || error.message || error}`);
        return {
            status: HttpStatusCode.InternalServerError,
            message: `Error while validating PAT for ${hostName}`,
        };
    }
}

module.exports = {
    probotAppExist,
    getPublicKey,
    createOrUpdateSecret,
    createVeracodeRepo,
    fetchOrganizations,
    fetchAppDetails,
    fetchRepoByName,
    fetchOrganizationById,
    fetchOrgAppInstallations,
    fetchUserOrganizationsMembership,
    uninstallApp,
    deleteRepository,
    validatePAT
};