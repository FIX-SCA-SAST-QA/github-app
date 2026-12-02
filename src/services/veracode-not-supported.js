const { updateChecks } = require('./check-services/checks');

async function updateChecksForVeracodeNotSupported(run, context, artifacts, host) {
  let notSupported = {
    annotations: [],
    title: 'Veracode - SAST/SCA Not Supported Repository',
    summary: `Veracode SAST/SCA is not supported for this repository`
  };
  await updateChecks(run, context, notSupported, context.payload.workflow_run?.conclusion, host)
}

module.exports = {
  updateChecksForVeracodeNotSupported,
}