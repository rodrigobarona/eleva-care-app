import {
  sendHeartbeatFailure,
  sendHeartbeatSuccess,
} from '@/lib/integrations/betterstack/heartbeat';
import { alertAdmin } from '@/lib/monitoring/admin-alert';
import { reportCronRun } from '@/lib/monitoring/cron-job';

jest.mock('@/lib/integrations/betterstack/heartbeat', () => ({
  sendHeartbeatSuccess: jest.fn(),
  sendHeartbeatFailure: jest.fn(),
}));
jest.mock('@/lib/monitoring/admin-alert', () => ({ alertAdmin: jest.fn() }));

const success = sendHeartbeatSuccess as jest.Mock;
const failure = sendHeartbeatFailure as jest.Mock;
const alert = alertAdmin as jest.Mock;

describe('reportCronRun', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.BETTERSTACK_APPOINTMENT_REMINDERS_HEARTBEAT = 'https://hb.example/reminders';
  });

  it('sends a green heartbeat for a clean run, and no alert', async () => {
    await reportCronRun('appointment-reminders', { failed: 0, total: 4 });
    expect(success).toHaveBeenCalledWith({
      url: 'https://hb.example/reminders',
      jobName: '24-hour appointment reminders',
    });
    expect(failure).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it('turns the heartbeat red and alerts when items failed', async () => {
    await reportCronRun('appointment-reminders', { failed: 1, total: 4 });
    expect(success).not.toHaveBeenCalled();
    expect(failure).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://hb.example/reminders' }),
      expect.objectContaining({ message: '1 of 4 item(s) failed' }),
    );
    expect(alert).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'cron:appointment-reminders',
        title: '24-hour appointment reminders: 1 of 4 item(s) failed',
      }),
    );
  });

  it('reports a run that threw with its error', async () => {
    const error = new Error('db down');
    await reportCronRun('process-pending-payouts', { error });
    expect(failure).toHaveBeenCalledWith(expect.anything(), error);
    expect(alert).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Expert payout to bank failed', error }),
    );
  });

  it('treats a problem without failed items as a failure (e.g. lock unavailable)', async () => {
    await reportCronRun('process-pending-payouts', { problem: 'payout lock unavailable' });
    expect(success).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Expert payout to bank: payout lock unavailable' }),
    );
  });
});
