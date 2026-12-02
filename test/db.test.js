const { AppDataSource, connectDatabase } = require('../src/db');
const logger = require('../src/utils/logging');

// Set environment variable for consistent testing
process.env.POSTGRES_DB_NAME = 'github_integration_tool_dev';

// Mock logger
jest.mock('../src/utils/logging', () => ({
  info: jest.fn(),
  error: jest.fn(),
}));

(process.env.CI === 'true' ? describe.skip : describe)('connectDatabase', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should log success message if database connects successfully', async () => {
    // Mock successful initialize
    AppDataSource.initialize = jest.fn().mockResolvedValue();

    await connectDatabase();

    expect(AppDataSource.initialize).toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining('Connection with')
    );
  });

  it('should log error message if database connection fails', async () => {
    const mockError = new Error('Connection failed');
    AppDataSource.initialize = jest.fn().mockRejectedValue(mockError);

    await expect(connectDatabase()).rejects.toThrow('Connection failed');

    expect(AppDataSource.initialize).toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringMatching(/Error while connecting to the github_integration_tool_dev database: Error: Connection failed/)
    );
  });
});
