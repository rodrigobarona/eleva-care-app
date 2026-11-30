import { qstash } from '@/config/qstash';
import {
  desiredSchedules,
  planScheduleSync,
  PRODUCTION_APP_URL,
  syncQStashSchedules,
} from '@/lib/integrations/qstash/schedules';
import { describe, expect, it } from '@jest/globals';

const base = PRODUCTION_APP_URL;

describe('QStash schedule sync', () => {
  it('derives one fixed-id schedule per configured cron job, aimed at production', () => {
    const desired = desiredSchedules(base);
    expect(desired).toHaveLength(Object.keys(qstash.schedules).length);
    expect(desired).toContainEqual({
      scheduleId: 'eleva-process-expert-transfers',
      destination: `${base}/api/cron/process-expert-transfers`,
      cron: '0 8 * * *',
    });
    expect(new Set(desired.map((schedule) => schedule.scheduleId)).size).toBe(desired.length);
  });

  it('creates missing schedules, updates drifted ones and leaves matching ones alone', () => {
    const desired = [
      { scheduleId: 'eleva-a', destination: `${base}/api/cron/a`, cron: '0 1 * * *' },
      { scheduleId: 'eleva-b', destination: `${base}/api/cron/b`, cron: '0 2 * * *' },
      { scheduleId: 'eleva-c', destination: `${base}/api/cron/c`, cron: '0 3 * * *' },
    ];
    const existing = [
      { scheduleId: 'eleva-a', destination: `${base}/api/cron/a`, cron: '0 1 * * *', retries: 3 },
      {
        scheduleId: 'eleva-b',
        destination: 'https://preview.vercel.app/api/cron/b',
        cron: '0 2 * * *',
        retries: 3,
      },
    ];

    const changes = planScheduleSync(existing, desired, 3);
    expect(changes.map((change) => [change.action, change.scheduleId])).toEqual([
      ['unchanged', 'eleva-a'],
      ['update', 'eleva-b'],
      ['create', 'eleva-c'],
    ]);
    expect(changes[1].reason).toContain('preview.vercel.app');
  });

  it('removes leftover schedules for our cron routes, wherever they point, and nothing else', () => {
    const desired = [
      { scheduleId: 'eleva-a', destination: `${base}/api/cron/a`, cron: '0 1 * * *' },
    ];
    const existing = [
      // Old random-id schedule for the same job: would run it twice.
      { scheduleId: 'scd_old', destination: `${base}/api/cron/a`, cron: '0 1 * * *' },
      // Created by a preview build: would run crons on a preview deployment.
      {
        scheduleId: 'scd_preview',
        destination: 'https://x.vercel.app/api/cron/a',
        cron: '0 1 * * *',
      },
      // Something unrelated on the same QStash account: left alone.
      { scheduleId: 'scd_other', destination: 'https://other.example/api/jobs', cron: '0 5 * * *' },
    ];

    const deleted = planScheduleSync(existing, desired, 3)
      .filter((change) => change.action === 'delete')
      .map((change) => change.scheduleId);
    expect(deleted).toEqual(['scd_old', 'scd_preview']);
  });

  it('refuses to aim schedules anywhere but production unless told to', async () => {
    const previous = process.env.QSTASH_TOKEN;
    process.env.QSTASH_TOKEN = 'test-token';
    try {
      await expect(syncQStashSchedules({ baseUrl: 'https://preview.vercel.app' })).rejects.toThrow(
        'Refusing to point schedules',
      );
    } finally {
      process.env.QSTASH_TOKEN = previous;
    }
  });
});
