jest.mock('../../src/utils/logging', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const { applyPatchesToContent } = require('../../src/utils/fix-for-sca-util');

// Expected outputs follow sca-fix ApplyChange (internal/engine/patch_application.go)
const apply = (content, change) => applyPatchesToContent(content, [{ file: 'pom.xml', ...change }]);

describe('applyPatchesToContent matches sca-fix', () => {
    it('replaces every occurrence', () => {
        expect(apply('a 1.0 b 1.0', { action: 'replace', search: '1.0', replace: '2.0' })).toBe('a 2.0 b 2.0');
    });

    it('treats a missing action as replace', () => {
        expect(apply('v1', { search: 'v1', replace: 'v2' })).toBe('v2');
    });

    it('accepts an action in any case', () => {
        expect(apply('v1', { action: 'Replace', search: 'v1', replace: 'v2' })).toBe('v2');
    });

    it('allows replacing with an empty string', () => {
        expect(apply('keep drop', { action: 'replace', search: ' drop', replace: '' })).toBe('keep');
    });

    it('rejects replace without a replacement', () => {
        expect(() => apply('v1', { action: 'replace', search: 'v1' })).toThrow("replace requires both 'search' and 'replace'");
    });

    it('inserts after the anchor when no position is given', () => {
        expect(apply('<deps>\n</deps>', { action: 'insert', content: '  <dep/>\n', anchor: { search: '<deps>\n' } }))
            .toBe('<deps>\n  <dep/>\n</deps>');
    });

    it('adds a newline between the anchor and the snippet after it', () => {
        expect(apply('<a></a>', { action: 'insert', content: 'x', anchor: { search: '<a>', position: 'after' } }))
            .toBe('<a>\nx</a>');
    });

    it('inserts before the anchor with a separating newline', () => {
        expect(apply('<b/>', { action: 'insert', content: '<a/>', anchor: { search: '<b/>', position: 'before' } }))
            .toBe('<a/>\n<b/>');
    });

    it('leaves content unchanged when the anchor is not found', () => {
        expect(apply('text', { action: 'insert', content: 'x', anchor: { search: 'missing' } })).toBe('text');
    });

    it('appends when there is no anchor', () => {
        expect(apply('a', { action: 'insert', content: 'b' })).toBe('ab');
    });

    it('removes by content when search is absent', () => {
        expect(apply('a-b-c', { action: 'remove', content: '-' })).toBe('abc');
    });

    it('rejects an unknown action', () => {
        expect(() => apply('a', { action: 'rename', search: 'a' })).toThrow('unknown action: rename');
    });
});
