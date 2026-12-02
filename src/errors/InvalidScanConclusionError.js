class InvalidScanConclusionError extends Error {
    constructor(message) {
      super(message);
      this.name = 'InvalidScanConclusionError';
    }
  }

  module.exports = InvalidScanConclusionError;