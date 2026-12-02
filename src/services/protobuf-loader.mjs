// ES Module loader for protobuf schemas
// This file is .mjs so it can use import/export syntax

let schemas = null;
let loadingPromise = null;

export async function loadSchemas() {
  if (schemas) {
    return schemas;
  }

  if (loadingPromise) {
    return loadingPromise;
  }

  loadingPromise = (async () => {
    try {
      console.log('📊 [ANALYTICS] Loading protobuf schemas from schema-repoanalytics...');

      // Import the ES module
      schemas = await import('@repo-tools/schema-repoanalytics/repotools/analytics/v1/context_pb.js');

      if (!schemas || Object.keys(schemas).length === 0) {
        throw new Error('No exports in protobuf schemas');
      }

      // Also import the create function from @bufbuild/protobuf
      const { create } = await import('@bufbuild/protobuf');

      console.log('✅ [ANALYTICS] Protobuf schemas loaded successfully');
      console.log(`✅ [ANALYTICS] Available: ${Object.keys(schemas).slice(0, 5).join(', ')}...`);

      // Add create function to schemas
      schemas.create = create;

      return schemas;
    } catch (error) {
      console.error('❌ [ANALYTICS] Failed to load protobuf schemas:', error.message);
      loadingPromise = null;
      throw error;
    }
  })();

  return loadingPromise;
}

export function getSchemas() {
  return schemas;
}

export function isReady() {
  return schemas !== null;
}
