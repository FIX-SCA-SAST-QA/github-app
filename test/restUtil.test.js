const axios = require('axios');
const logger = require('../src/utils/logging');
const RestUtil = require('../src/utils/restUtil');

jest.mock('axios'); // Mock the axios module

jest.mock('../src/utils/logging', () => ({
  info: jest.fn(),
  error: jest.fn(),
}));

describe('RestUtil', () => {
  const mockUrl = 'https://example.com/api';
  const mockHeaders = { 'X-Custom-Header': 'value' };
  const mockBody = { key: 'value' };

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('request', () => {
    it('should make a GET request and return the response', async () => {
      const mockResponse = { status: 200, data: { message: 'Success' } };
      (axios).mockResolvedValueOnce(mockResponse);

      const response = await RestUtil.request(mockUrl, 'GET', null, mockHeaders);

      expect(axios).toHaveBeenCalledWith({
        url: mockUrl,
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...mockHeaders,
        },
        data: undefined,
      });
      expect(response).toEqual({ status: 200, data: { message: 'Success' } });
      expect(logger.info).toHaveBeenCalledTimes(2); // Check for both request and response logs
    });

    it('should make a POST request and return the response', async () => {
      const mockResponse = { status: 201, data: { id: 1 } };
      (axios).mockResolvedValueOnce(mockResponse);

      const response = await RestUtil.request(mockUrl, 'POST', mockBody, mockHeaders);

      expect(axios).toHaveBeenCalledWith({
        url: mockUrl,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...mockHeaders,
        },
        data: mockBody,
      });
      expect(response).toEqual({ status: 201, data: { id: 1 } });
      expect(logger.info).toHaveBeenCalledTimes(2);
    });

    it('should handle successful PUT request', async () => {
      const mockResponse = { status: 200, data: { message: 'Updated' } };
      (axios).mockResolvedValueOnce(mockResponse);

      const response = await RestUtil.request(mockUrl, 'PUT', mockBody, mockHeaders);

      expect(axios).toHaveBeenCalledWith({
        url: mockUrl,
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...mockHeaders,
        },
        data: mockBody,
      });
      expect(response).toEqual({ status: 200, data: { message: 'Updated' } });
      expect(logger.info).toHaveBeenCalledTimes(2);
    });


    it('should handle successful DELETE request', async () => {
      const mockResponse = { status: 204 };
      (axios).mockResolvedValueOnce(mockResponse);

      const response = await RestUtil.request(mockUrl, 'DELETE', null, mockHeaders);

      expect(axios).toHaveBeenCalledWith({
        url: mockUrl,
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...mockHeaders,
        },
        data: undefined,
      });
      expect(response).toEqual({ status: 204, data: undefined }); // Adjust based on your expected response
      expect(logger.info).toHaveBeenCalledTimes(2);
    });


    it('should handle axios error with response', async () => {
      const mockError = { response: { status: 400, data: { message: 'Bad Request' } }, message: "Request failed with status code 400" };
      (axios).mockRejectedValueOnce(mockError);

      const response = await RestUtil.request(mockUrl, 'GET', null, mockHeaders);
      expect(response).toEqual({
        status: 400,
        data: { message: 'Bad Request' },
        error: "Request failed with status code 400",
      });
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('should handle axios error without response', async () => {
      const mockError = 'Error while processing request.';
      (axios).mockRejectedValueOnce(mockError);

      const response = await RestUtil.request(mockUrl, 'GET', null, mockHeaders);
      expect(response).toEqual({
        status: 500,
        data: null,
        message: 'Error while processing request.',
        error: undefined
      });
      expect(logger.error).toHaveBeenCalledTimes(1);
    });
  });

  describe('get', () => {
    it('should call request with GET method', async () => {
      const mockResponse = { status: 200, data: { message: 'Success' } };
      (axios).mockResolvedValueOnce(mockResponse);
      await RestUtil.get(mockUrl, mockHeaders);
      expect(axios).toHaveBeenCalledWith({
        url: mockUrl,
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...mockHeaders,
        },
        data: undefined,
      });
    });
  });

  describe('post', () => {
    it('should call request with POST method', async () => {
      const mockResponse = { status: 201, data: { id: 1 } };
      (axios).mockResolvedValueOnce(mockResponse);
      await RestUtil.post(mockUrl, mockBody, mockHeaders);
      expect(axios).toHaveBeenCalledWith({
        url: mockUrl,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...mockHeaders,
        },
        data: mockBody,
      });
    });
  });

  describe('put', () => {
    it('should call request with PUT method', async () => {
      const mockResponse = { status: 200, data: { message: 'Updated' } };
      (axios).mockResolvedValueOnce(mockResponse);
      await RestUtil.put(mockUrl, mockBody, mockHeaders);
      expect(axios).toHaveBeenCalledWith({
        url: mockUrl,
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...mockHeaders,
        },
        data: mockBody,
      });
    });
  });

  describe('delete', () => {
    it('should call request with DELETE method', async () => {
      const mockResponse = { status: 204 };
      (axios).mockResolvedValueOnce(mockResponse);
      await RestUtil.delete(mockUrl, mockHeaders);
      expect(axios).toHaveBeenCalledWith({
        url: mockUrl,
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...mockHeaders,
        },
        data: undefined,
      });
    });
  });
});