class InvalidScanTypeError extends Error {
    constructor(message) {
      super(message);
      this.name = 'InvalidScanTypeError';
    }
  }

  module.exports = InvalidScanTypeError;