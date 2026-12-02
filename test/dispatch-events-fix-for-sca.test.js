jest.mock('../src/services/github-client', () => ({ createDispatchEvent: jest.fn() }));
jest.mock('../src/services/fixRequestRepository', () => ({ storeFixRequest: jest.fn() }));
jest.mock('../src/services/service', () => ({ addScanDetails: jest.fn() }));

const { createDispatchEvent } = require('../src/services/github-client');
const { storeFixRequest } = require('../src/services/fixRequestRepository');
const { triggerDispatchEvent } = require('../src/dispatch-event-services/dispatch-events');

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function dispatchData() {
  return {
    context: {
      name: 'issue_comment',
      octokit: {},
      payload: {
        installation: { id: 42 },
        repository: { full_name: 'acme/app', owner: { login: 'acme' } },
      },
    },
    profile_name: 'acme/app',
    payload: {
      token: 't',
      repository: { owner: 'acme', name: 'app', full_name: 'acme/app', branch: 'feature' },
      workflow_name: 'app',
    },
  };
}

const fixEvent = {
  event_type: 'veracode-fix-for-sca',
  event_trigger: 'veracode-fix-for-sca',
  repository: 'veracode',
  branch: 'feature',
  issue_number: 7,
  workflow_run_id: 123,
  artifact_id: 456,
  fix_sca_params: '--fix-id 1',
};

function sentUserConfig() {
  return createDispatchEvent.mock.calls[0][4].user_config;
}

describe('triggerDispatchEvent fix request storage', () => {
  beforeEach(() => jest.clearAllMocks());

  test('stores a fix request and sends its correlation_id', async () => {
    await triggerDispatchEvent(fixEvent, dispatchData(), 'github.com');

    expect(storeFixRequest).toHaveBeenCalledTimes(1);
    const stored = storeFixRequest.mock.calls[0][0];
    expect(stored).toMatchObject({
      installation_id: 42,
      repository: 'acme/app',
      ref_name: 'feature',
      issue_number: 7,
      api_url: 'https://api.github.com',
      host: 'github.com',
    });
    expect(stored.correlation_id).toMatch(UUID_V4);
    expect(sentUserConfig().correlation_id).toBe(stored.correlation_id);
  });

  test('uses the enterprise API URL for a GHES host', async () => {
    await triggerDispatchEvent(fixEvent, dispatchData(), 'ghe.acme.com');

    expect(storeFixRequest.mock.calls[0][0].api_url).toBe('https://ghe.acme.com/api/v3');
  });

  test('dispatches without correlation_id when the store fails', async () => {
    storeFixRequest.mockRejectedValueOnce(new Error('db down'));

    await triggerDispatchEvent(fixEvent, dispatchData(), 'github.com');

    expect(createDispatchEvent).toHaveBeenCalledTimes(1);
    expect(sentUserConfig()).not.toHaveProperty('correlation_id');
  });

  test('does not store a fix request for other event types', async () => {
    const scanEvent = { event_type: 'veracode-sca-scan', event_trigger: 'veracode-sca-scan', repository: 'veracode' };

    await triggerDispatchEvent(scanEvent, dispatchData(), 'github.com');

    expect(storeFixRequest).not.toHaveBeenCalled();
    expect(sentUserConfig()).not.toHaveProperty('correlation_id');
  });
});
