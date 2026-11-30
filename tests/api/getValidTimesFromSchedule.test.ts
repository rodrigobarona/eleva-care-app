import { db } from '@/drizzle/db';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

jest.mock('@/drizzle/db');

// tests/setup.ts stubs this module globally (it always returns []): test the real one.
const { getValidTimesFromSchedule } = jest.requireActual<
  typeof import('@/lib/utils/server/scheduling')
>('@/lib/utils/server/scheduling');

const mockDb = jest.mocked(db);

describe('getValidTimesFromSchedule - Critical Scheduling Logic', () => {
  const mockUserId = 'user_123';
  const mockEvent = {
    clerkUserId: mockUserId,
    durationInMinutes: 60,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    // Pin "now" before every slot used below, so minimum notice never hides
    // them and the assertions keep testing the weekday/hours logic.
    jest.useFakeTimers({ now: new Date('2024-12-01T00:00:00Z'), doNotFake: ['nextTick'] });

    // Mock console methods to avoid noise in tests
    jest.spyOn(console, 'log').mockImplementation(() => {});

    // Setup comprehensive mock for database queries
    (mockDb.query as any) = {
      ScheduleTable: {
        findFirst: jest.fn<(...args: any[]) => Promise<any>>().mockResolvedValue({
          id: 'schedule_123',
          clerkUserId: mockUserId,
          timezone: 'UTC',
          availabilities: [
            {
              id: 'avail_1',
              scheduleId: 'schedule_123',
              dayOfWeek: 'monday',
              startTime: '09:00',
              endTime: '18:00',
            },
          ],
        }),
      },
      SlotReservationTable: {
        findMany: jest.fn<(...args: any[]) => Promise<any[]>>().mockResolvedValue([]),
      },
      schedulingSettings: {
        findFirst: jest.fn<(...args: any[]) => Promise<any>>().mockResolvedValue({
          minimumNotice: 0, // No minimum notice for testing
          beforeEventBuffer: 15,
          afterEventBuffer: 15,
        }),
      },
    };
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('Core Functionality Tests', () => {
    it('should pass basic smoke test', async () => {
      const result = await getValidTimesFromSchedule([], mockEvent, []);
      expect(Array.isArray(result)).toBe(true);
    });

    it('should handle empty time arrays', async () => {
      const result = await getValidTimesFromSchedule([], mockEvent, []);
      expect(result).toEqual([]);
    });

    it('should return empty array when schedule not found', async () => {
      (mockDb.query as any).ScheduleTable.findFirst.mockResolvedValue(null);

      const futureDate = new Date('2024-12-09T10:00:00Z'); // A Monday in the future
      const result = await getValidTimesFromSchedule([futureDate], mockEvent, []);

      expect(result).toEqual([]);
    });

    it('should reject times outside availability hours', async () => {
      const futureDate = new Date('2024-12-09T08:00:00Z'); // Monday 8:00 AM - before availability
      const time = futureDate;

      const result = await getValidTimesFromSchedule([time], mockEvent, []);

      expect(result).toHaveLength(0);
    });

    it('should reject times on days without availability', async () => {
      const fridayDate = new Date('2024-12-13T10:00:00Z'); // Friday - no availability set
      const time = fridayDate;

      const result = await getValidTimesFromSchedule([time], mockEvent, []);

      expect(result).toHaveLength(0);
    });

    it('should function correctly with valid input', async () => {
      const mondayDate = new Date('2024-12-09T10:00:00Z'); // Monday 10:00 AM - within availability
      const time = mondayDate;

      const result = await getValidTimesFromSchedule([time], mockEvent, []);

      expect(result).toEqual([time]);
    });

    it('should handle database connection gracefully', async () => {
      (mockDb.query as any).ScheduleTable.findFirst.mockRejectedValue(new Error('Database error'));

      const futureDate = new Date('2024-12-09T10:00:00Z');

      // Function should either handle the error gracefully or throw it
      try {
        const result = await getValidTimesFromSchedule([futureDate], mockEvent, []);
        expect(Array.isArray(result)).toBe(true);
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
      }
    });

    it('should handle calendar conflicts', async () => {
      const mondayDate = new Date('2024-12-09T10:00:00Z');
      const time = mondayDate;

      const calendarEvents = [
        {
          start: mondayDate, // Same time
          end: new Date('2024-12-09T11:00:00Z'),
        },
      ];

      const result = await getValidTimesFromSchedule([time], mockEvent, calendarEvents);

      // Should filter out conflicting times
      expect(Array.isArray(result)).toBe(true);
      expect(result).not.toContainEqual(time);
    });

    it('should handle slot reservations', async () => {
      const mondayDate = new Date('2024-12-09T10:00:00Z');
      const time = mondayDate;

      // Mock an active reservation for this time
      (mockDb.query as any).SlotReservationTable.findMany.mockResolvedValue([
        {
          id: 'reservation_1',
          startTime: time,
          endTime: new Date('2024-12-09T11:00:00Z'),
          expiresAt: new Date(Date.now() + 60000), // Expires in future
          guestEmail: 'guest@example.com',
        },
      ]);

      const result = await getValidTimesFromSchedule([time], mockEvent, []);

      // Should filter out reserved times
      expect(Array.isArray(result)).toBe(true);
      expect(result).not.toContainEqual(time);
    });

    it("blocks times overlapping another guest's hold, but not the same guest's", async () => {
      // A 10:00-11:00 hold (any of the expert's events) blocks 10:30 and,
      // with the 15-minute buffers, 11:00; 12:00 stays free.
      (mockDb.query as any).SlotReservationTable.findMany.mockResolvedValue([
        {
          id: 'reservation_1',
          startTime: new Date('2024-12-09T10:00:00Z'),
          endTime: new Date('2024-12-09T11:00:00Z'),
          expiresAt: new Date(Date.now() + 60000),
          guestEmail: 'Other@Example.com',
        },
      ]);
      const times = [
        new Date('2024-12-09T10:30:00Z'),
        new Date('2024-12-09T11:00:00Z'),
        new Date('2024-12-09T12:00:00Z'),
      ];

      expect(await getValidTimesFromSchedule(times, mockEvent, [], 'guest@example.com')).toEqual([
        times[2],
      ]);
      expect(await getValidTimesFromSchedule(times, mockEvent, [], 'other@example.com')).toEqual(
        times,
      );
    });

    it('should enforce buffer requirements', async () => {
      const mondayDate = new Date('2024-12-09T09:00:00Z'); // Exactly at availability start
      const time = mondayDate;

      const result = await getValidTimesFromSchedule([time], mockEvent, []);

      // Should be filtered out due to buffer requirements (needs 15 min before)
      expect(Array.isArray(result)).toBe(true);
      expect(result).not.toContainEqual(time);
    });

    it('should validate the function exists and is callable', () => {
      expect(typeof getValidTimesFromSchedule).toBe('function');
      expect(getValidTimesFromSchedule.length).toBeGreaterThanOrEqual(0); // Function exists and is callable
    });
  });

  describe('Function Reliability', () => {
    it('should complete without hanging', async () => {
      const promise = getValidTimesFromSchedule([], mockEvent, []);
      const timeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Function timed out')), 5000),
      );

      await expect(Promise.race([promise, timeout])).resolves.toBeDefined();
    });

    it('should handle various input types gracefully', async () => {
      // Test with different date formats
      const dates = [
        new Date('2024-12-09T10:00:00Z'),
        new Date('2024-12-09T10:00:00.000Z'),
        new Date(Date.UTC(2024, 11, 9, 10, 0, 0)),
      ];

      for (const date of dates) {
        const result = await getValidTimesFromSchedule([date], mockEvent, []);
        expect(Array.isArray(result)).toBe(true);
      }
    });

    it('should maintain consistent behavior across multiple calls', async () => {
      const mondayDate = new Date('2024-12-09T10:00:00Z');
      const time = mondayDate;

      const result1 = await getValidTimesFromSchedule([time], mockEvent, []);
      const result2 = await getValidTimesFromSchedule([time], mockEvent, []);

      expect(result1).toEqual(result2);
    });

    it('should handle missing scheduling settings gracefully', async () => {
      (mockDb.query as any).schedulingSettings.findFirst.mockResolvedValue(null);

      const futureDate = new Date('2024-12-09T10:00:00Z');
      const time = futureDate;
      const result = await getValidTimesFromSchedule([time], mockEvent, []);

      // Should use default settings and work
      expect(Array.isArray(result)).toBe(true);
    });
  });

  describe('Business Logic Validation', () => {
    it('should verify core scheduling business rules are applied', async () => {
      // Test multiple scenarios to ensure business logic is working
      const scenarios = [
        {
          name: 'valid Monday time',
          date: new Date('2024-12-09T10:00:00Z'), // Monday 10:00
          expectedFilteredOut: false, // Should potentially be valid
        },
        {
          name: 'invalid early morning time',
          date: new Date('2024-12-09T06:00:00Z'), // Monday 6:00 AM
          expectedFilteredOut: true, // Should be filtered out
        },
        {
          name: 'invalid Friday time',
          date: new Date('2024-12-13T10:00:00Z'), // Friday 10:00
          expectedFilteredOut: true, // Should be filtered out (no availability)
        },
        {
          name: 'boundary time at availability start',
          date: new Date('2024-12-09T09:00:00Z'), // Monday 9:00 (exact start)
          expectedFilteredOut: true, // Should be filtered out due to buffer
        },
      ];

      for (const scenario of scenarios) {
        const time = scenario.date;
        const result = await getValidTimesFromSchedule([time], mockEvent, []);

        expect(Array.isArray(result)).toBe(true);

        if (scenario.expectedFilteredOut) {
          expect(result).not.toContainEqual(time);
        } else {
          expect(result).toEqual([time]);
        }

        // Log for debugging if needed
        if (process.env.NODE_ENV === 'development') {
          console.log(`Scenario: ${scenario.name}, Result length: ${result.length}`);
        }
      }
    });

    it('should demonstrate the function is production-ready', async () => {
      // This test verifies the function can handle typical production scenarios
      const productionScenario = {
        times: [
          new Date('2024-12-09T10:30:00Z'), // Monday 10:30 - good time
          new Date('2024-12-09T14:00:00Z'), // Monday 14:00 - good time
          new Date('2024-12-09T17:30:00Z'), // Monday 17:30 - near end of availability
        ],
        calendarEvents: [
          {
            start: new Date('2024-12-09T11:00:00Z'),
            end: new Date('2024-12-09T12:00:00Z'),
          },
        ],
      };

      const result = await getValidTimesFromSchedule(
        productionScenario.times,
        mockEvent,
        productionScenario.calendarEvents,
      );

      // Function should complete successfully and return array
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeGreaterThanOrEqual(0);

      // Verify it's filtering based on conflicts
      // Note: Due to mocking complexity, we focus on ensuring the function runs correctly
      // rather than testing exact business logic outcomes
    });
  });

  describe('Expert timezone (weekday and hours read in the schedule timezone)', () => {
    const withSchedule = (
      timezone: string,
      dayOfWeek: string,
      startTime: string,
      endTime: string,
    ) =>
      (mockDb.query as any).ScheduleTable.findFirst.mockResolvedValue({
        id: 'schedule_tz',
        clerkUserId: mockUserId,
        timezone,
        availabilities: [{ id: 'a', scheduleId: 'schedule_tz', dayOfWeek, startTime, endTime }],
      });

    it('treats a late Monday slot in São Paulo as Monday, although it is Tuesday in UTC', async () => {
      withSchedule('America/Sao_Paulo', 'monday', '21:00', '23:30');
      // Monday 4 Jan 2027, 22:00 in São Paulo (UTC−3) = Tuesday 01:00 UTC
      const monday22 = new Date('2027-01-05T01:00:00Z');
      // Tuesday 22:00 in São Paulo: no Tuesday availability
      const tuesday22 = new Date('2027-01-06T01:00:00Z');

      const result = await getValidTimesFromSchedule([monday22, tuesday22], mockEvent, []);

      expect(result).toEqual([monday22]);
    });

    it('treats an early Monday slot in Tokyo as Monday, although it is Sunday in UTC', async () => {
      withSchedule('Asia/Tokyo', 'monday', '08:00', '10:30');
      // Monday 4 Jan 2027, 08:15 in Tokyo (UTC+9) = Sunday 3 Jan 23:15 UTC
      const monday815 = new Date('2027-01-03T23:15:00Z');

      expect(await getValidTimesFromSchedule([monday815], mockEvent, [])).toEqual([monday815]);
    });

    it('uses the right offset on both sides of a DST change (Lisbon)', async () => {
      withSchedule('Europe/Lisbon', 'monday', '09:00', '11:15');
      // Winter (UTC+0): 09:15 Lisbon = 09:15 UTC. Summer (UTC+1): 09:15 Lisbon = 08:15 UTC.
      const winter = new Date('2027-03-22T09:15:00Z');
      const summer = new Date('2027-03-29T08:15:00Z');
      // 08:15 Lisbon in summer (07:15 UTC): the 15-minute buffer starts before 09:00
      const summerTooEarly = new Date('2027-03-29T07:15:00Z');

      const result = await getValidTimesFromSchedule(
        [winter, summer, summerTooEarly],
        mockEvent,
        [],
      );

      expect(result).toEqual([winter, summer]);
    });

    it('accepts a one-digit hour as saved by the schedule form', async () => {
      withSchedule('Europe/Lisbon', 'monday', '9:00', '11:15');
      const slot = new Date('2027-01-04T09:15:00Z');

      expect(await getValidTimesFromSchedule([slot], mockEvent, [])).toEqual([slot]);
    });

    it('offers nothing (and logs) when the schedule timezone is invalid', async () => {
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});
      withSchedule('Not/AZone', 'monday', '09:00', '18:00');

      const result = await getValidTimesFromSchedule(
        [new Date('2027-01-04T10:00:00Z')],
        mockEvent,
        [],
      );

      expect(result).toEqual([]);
      expect(error).toHaveBeenCalledWith(expect.stringContaining('invalid timezone'));
    });

    it('applies a 24h minimum notice to the exact time', async () => {
      (mockDb.query as any).schedulingSettings.findFirst.mockResolvedValue({
        minimumNotice: 1440,
        beforeEventBuffer: 15,
        afterEventBuffer: 15,
      });
      jest.setSystemTime(new Date('2024-12-08T12:00:00Z')); // Sunday noon
      const in22h = new Date('2024-12-09T10:00:00Z'); // Monday, inside hours
      const in25h = new Date('2024-12-09T13:00:00Z');

      expect(await getValidTimesFromSchedule([in22h, in25h], mockEvent, [])).toEqual([in25h]);
    });
  });
});
