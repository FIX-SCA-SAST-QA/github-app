const { mapConcurrent } = require('../../src/utils/util');

describe('mapConcurrent', () => {
    it('settles every item even when one rejects beyond the concurrency limit', async () => {
        const items = Array.from({ length: 20 }, (_, i) => i);

        const results = await mapConcurrent(items, async (i) => {
            if (i === 3 || i === 17) {
                throw new Error(`boom ${i}`);
            }
            return i * 2;
        }, 4);

        expect(results).toHaveLength(20);
        expect(results.filter(r => r.status === 'rejected')).toHaveLength(2);
        expect(results[3].reason.message).toBe('boom 3');
        expect(results[17].reason.message).toBe('boom 17');
        expect(results[0]).toEqual({ status: 'fulfilled', value: 0 });
        expect(results[19]).toEqual({ status: 'fulfilled', value: 38 });
    });

    it('never runs more than `concurrency` tasks at once', async () => {
        let running = 0;
        let peak = 0;

        await mapConcurrent(Array.from({ length: 12 }, (_, i) => i), async () => {
            running += 1;
            peak = Math.max(peak, running);
            await new Promise(resolve => setTimeout(resolve, 5));
            running -= 1;
        }, 3);

        expect(peak).toBeLessThanOrEqual(3);
    });

    it('returns an empty array for no items', async () => {
        await expect(mapConcurrent([], async () => 1, 4)).resolves.toEqual([]);
    });
});
