// Wrapper to load protobuf schemas
// Uses CommonJS .cjs files from transpiled schema-repoanalytics

const path = require('path');

let schemas = null;

// Load schemas synchronously (CommonJS .cjs files)
function loadSchemasSync() {
  if (schemas) {
    return schemas;
  }

  try {


    // Load all required protobuf files
    const contextPbPath = path.join(__dirname, '../..', 'node_modules/@repo-tools/schema-repoanalytics/repotools/analytics/v1/context_pb.cjs');
    const eventMetadataPbPath = path.join(__dirname, '../..', 'node_modules/@repo-tools/schema-repoanalytics/repotools/analytics/v1/event_metadata_pb.cjs');
    const eventPbPath = path.join(__dirname, '../..', 'node_modules/@repo-tools/schema-repoanalytics/repotools/analytics/v1/event_pb.cjs');



    // Clear require cache to ensure fresh load
    delete require.cache[require.resolve(contextPbPath)];
    delete require.cache[require.resolve(eventMetadataPbPath)];
    delete require.cache[require.resolve(eventPbPath)];

    const contextPb = require(contextPbPath);
    const eventMetadataPb = require(eventMetadataPbPath);
    const eventPb = require(eventPbPath);





    if (!contextPb || Object.keys(contextPb).length === 0) {
      throw new Error('No exports in protobuf schemas');
    }

    // Also load create function from @bufbuild/protobuf

    const { create } = require('@bufbuild/protobuf');


    schemas = {
      ...contextPb,
      ...eventMetadataPb,
      ...eventPb,
      create
    };






    return schemas;
  } catch (error) {
    console.error('[ANALYTICS] Failed to load protobuf schemas');
    console.error('[ANALYTICS] Error message:', error.message);
    console.error('[ANALYTICS] Error stack:', error.stack.split('\n').slice(0, 5).join('\n'));
    throw error;
  }
}

// Export the loader
module.exports = {
  loadSchemasSync,
  getSchemas: () => schemas,
  isReady: () => schemas !== null
};
