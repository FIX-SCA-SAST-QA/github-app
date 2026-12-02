class InvalidScanStatusError extends Error {
    constructor(message) {
      super(message);
      this.name = 'InvalidScanStatusError';
    }
  }

  module.exports = InvalidScanStatusError;