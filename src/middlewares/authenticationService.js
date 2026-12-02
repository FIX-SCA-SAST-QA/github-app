const { getClaims } = require("@repo-tools/node-principal");
const { config } = require("dotenv");
const { encode } = require("he");
const appConfig = require('../app-config');
const logger = require("../utils/logging");
require('dotenv').config();
config({ path: ".env.local" });

const PRINCIPAL_HEADER_MISSING_ERR = "Principal missing";
const PRINCIPAL_CLAIMS_MISSING_USER_ID_ERR = "Principal claims is missing a userId";
const PRINCIPAL_CLAIMS_MISSING_ORGANIZATION_ID_ERR = "Principal claims is missing an organizationId";
const PRINCIPAL_UNAUTHORIZED = "Principal is not authorized to access this";

const PRINCIPAL_VERSIONS = ["1"];
const PRINCIPAL_HEADER_KEY = "X-AUTH-TOKEN";

if (!process.env.PRINCIPAL_SECRET_OR_PUBLIC_KEY) {
  throw new Error("Missing environment variable PRINCIPAL_SECRET_OR_PUBLIC_KEY");
}

const PRINCIPAL_SECRET_OR_PUBLIC_KEY = process.env.PRINCIPAL_SECRET_OR_PUBLIC_KEY;

/**
 * Get Claims from Principal. If userId or organizationId are missing from the principal,
 * then throw error.
 */
async function getClaimsFromPrincipal(principal) {
  const claims = await getClaims(
    principal,
    PRINCIPAL_SECRET_OR_PUBLIC_KEY,
    PRINCIPAL_VERSIONS,
  );

  if (!claims.sub.userId) throw new Error(PRINCIPAL_CLAIMS_MISSING_USER_ID_ERR);
  if (!claims.sub.organizationId) throw new Error(PRINCIPAL_CLAIMS_MISSING_ORGANIZATION_ID_ERR);

  return claims;
}

/**
 * Returns if the user is authorized based on their claims.
 * @param {Object} claims - the user's claims (from their principal)
 * @returns {boolean}
 */
function isAuthorized(claims) {
  return !!(
    claims?.sub?.permissions?.includes("repoScanDiscovery") &&
    claims?.sub?.features?.includes("ENABLE_REPO_SCANNING")
  );
}

/**
 * Get Principal from IncomingHttpHeaders.
 */
function getPrincipalFromHeaders(headers) {
  const { principalValue } = appConfig();
  if (principalValue) return principalValue;

  let principal =
    headers[PRINCIPAL_HEADER_KEY.toUpperCase()] ||
    headers[PRINCIPAL_HEADER_KEY.toLowerCase()];

  if (!principal) throw new Error(PRINCIPAL_HEADER_MISSING_ERR);
  if (Array.isArray(principal)) principal = principal[0];

  return principal;
}

/**
 * Express middleware to ensure that the principal is valid and has permission
 * to access the app.
 */
async function validatePrincipal(req, res, next) {
  try {
    const principal = getPrincipalFromHeaders(req.headers);
    const claims = await getClaimsFromPrincipal(principal);
    const authorized = isAuthorized(claims);

    if (authorized) {
      logger.info(JSON.stringify(`Authenticated username: ${claims.sub.username} userId: ${claims.sub.userUuid}|${claims.sub.userId} orgId: ${claims.sub.organizationUuid}|${claims.sub.organizationId} orgName: ${claims.sub.organizationName}`));
      next();
    } else {
      next(new Error(PRINCIPAL_UNAUTHORIZED));
    }
  } catch (error) {
    logger.warn(error);
    next(new Error(PRINCIPAL_UNAUTHORIZED));
  }
}

/**
 * Middleware to sanitize input from req.body, req.query, and req.params.
 */
function sanitizeRequest(req, res, next) {
  const sanitizeObject = (obj) => {
    for (let key in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, key) && typeof obj[key] === 'string') {
        obj[key] = encode(obj[key]);
      }
    }
  };

  sanitizeObject(req.body);
  sanitizeObject(req.query);
  sanitizeObject(req.params);

  next();
}

module.exports = {
  getClaimsFromPrincipal,
  getPrincipalFromHeaders,
  isAuthorized,
  PRINCIPAL_CLAIMS_MISSING_ORGANIZATION_ID_ERR,
  PRINCIPAL_CLAIMS_MISSING_USER_ID_ERR,
  PRINCIPAL_HEADER_MISSING_ERR,
  PRINCIPAL_UNAUTHORIZED,
  PRINCIPAL_VERSIONS,
  validatePrincipal,
  sanitizeRequest,
};
