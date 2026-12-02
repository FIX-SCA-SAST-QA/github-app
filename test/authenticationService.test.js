// Set required environment variables before imports
process.env.PRINCIPAL_SECRET_OR_PUBLIC_KEY = 'test-secret-key';

const {
  getClaimsFromPrincipal,
  isAuthorized,
  validatePrincipal,
  sanitizeRequest,
  PRINCIPAL_CLAIMS_MISSING_USER_ID_ERR,
  PRINCIPAL_CLAIMS_MISSING_ORGANIZATION_ID_ERR,
  PRINCIPAL_UNAUTHORIZED,
} = require('../src/middlewares/authenticationService');

const { getClaims } = require('@repo-tools/node-principal');
const { encode } = require('he');

jest.mock('@repo-tools/node-principal', () => ({
  getClaims: jest.fn(),
}));

jest.mock('../src/utils/logging', () => ({
  info: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
}));

describe('Principal Validation Middleware and Helpers', () => {
  const PRINCIPAL_HEADER_KEY = 'x-auth-token';

  beforeEach(() => {
    jest.clearAllMocks();
  });

  const mockRequest = (data) => ({
    headers: data.headers || {},
    body: data.body || {},
    query: data.query || {},
    params: data.params || {},
  });

  const mockResponse = () => {
    const res = {};
    res.status = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    return res;
  };

  const mockNext = jest.fn();

  describe('getClaimsFromPrincipal', () => {
    it('should throw error if userId is missing in claims', async () => {
      const mockClaims = { sub: {} };
      getClaims.mockResolvedValue(mockClaims);

      await expect(getClaimsFromPrincipal('principal')).rejects.toThrow(
        PRINCIPAL_CLAIMS_MISSING_USER_ID_ERR
      );
    });

    it('should throw error if organizationId is missing in claims', async () => {
      const mockClaims = { sub: { userId: '123' } };
      getClaims.mockResolvedValue(mockClaims);

      await expect(getClaimsFromPrincipal('principal')).rejects.toThrow(
        PRINCIPAL_CLAIMS_MISSING_ORGANIZATION_ID_ERR
      );
    });

    it('should return claims when userId and organizationId are present', async () => {
      const mockClaims = { sub: { userId: '123', organizationId: '456' } };
      getClaims.mockResolvedValue(mockClaims);

      const claims = await getClaimsFromPrincipal('principal');
      expect(claims).toEqual(mockClaims);
    });
  });

  describe('isAuthorized', () => {
    it('should return true if user has appropriate permissions and features', () => {
      const claims = {
        sub: {
          permissions: ['repoScanDiscovery'],
          features: ['ENABLE_REPO_SCANNING'],
        },
      };
      expect(isAuthorized(claims)).toBe(true);
    });

    it('should return false if user lacks permissions', () => {
      const claims = {
        sub: {
          permissions: [],
          features: ['ENABLE_REPO_SCANNING'],
        },
      };
      expect(isAuthorized(claims)).toBe(false);
    });

    it('should return false if user lacks features', () => {
      const claims = {
        sub: {
          permissions: ['repoScanDiscovery'],
          features: [],
        },
      };
      expect(isAuthorized(claims)).toBe(false);
    });
  });

  describe('validatePrincipal (middleware)', () => {
    it('should call next() if the principal is valid and authorized', async () => {
      const claims = {
        sub: {
          userId: '123',
          organizationId: '456',
          permissions: ['repoScanDiscovery'],
          features: ['ENABLE_REPO_SCANNING'],
        },
      };
      getClaims.mockResolvedValue(claims);

      const req = mockRequest({ headers: { 'x-auth-token': 'valid-token' } });
      const res = mockResponse();

      await validatePrincipal(req, res, mockNext);
      expect(mockNext).toHaveBeenCalled();
    });

    it('should call next with error if principal is unauthorized', async () => {
      const claims = {
        sub: {
          userId: '123',
          organizationId: '456',
          permissions: [],
          features: [],
        },
      };
      getClaims.mockResolvedValue(claims);

      const req = mockRequest({ headers: { 'x-auth-token': 'invalid-token' } });
      const res = mockResponse();

      await validatePrincipal(req, res, mockNext);
      expect(mockNext).toHaveBeenCalledWith(expect.any(Error));
      const errorArg = mockNext.mock.calls[0][0];
      expect(errorArg.message).toBe(PRINCIPAL_UNAUTHORIZED);
    });

    it('should call next with error if an exception occurs', async () => {
      getClaims.mockRejectedValue(new Error('Some error'));

      const req = mockRequest({ headers: { 'x-auth-token': 'error-token' } });
      const res = mockResponse();

      await validatePrincipal(req, res, mockNext);
      expect(mockNext).toHaveBeenCalledWith(expect.any(Error));
    });
  });

  describe('sanitizeRequest (middleware)', () => {
    it('should sanitize strings in body, query, and params', () => {
      const req = mockRequest({
        query: { search: 'hello <b>world</b>' },
        params: { id: '123 <img>' },
        body: { comment: 'drop <script>' },
      });

      const res = mockResponse();
      const next = jest.fn();

      sanitizeRequest(req, res, next);

      expect(req.query.search).toBe(encode('hello <b>world</b>'));
      expect(req.params.id).toBe(encode('123 <img>'));
      expect(req.body.comment).toBe(encode('drop <script>'));
      expect(next).toHaveBeenCalled();
    });
  });
});
