// Mock for next-intl/server to prevent ESM parsing issues in Jest

// Same English messages as the client mock (see ./next-intl.ts).
import { useTranslations as clientTranslations } from './next-intl';

export const getTranslations = jest.fn(
  async (options?: string | { namespace?: string; locale?: string }) =>
    clientTranslations(typeof options === 'string' ? options : options?.namespace),
);
export const getLocale = jest.fn(() => 'en');
export const getMessages = jest.fn(() => ({}));
export const getNow = jest.fn(() => new Date());
export const getRequestConfig = jest.fn(() => ({}));
export const getTimeZone = jest.fn(() => 'UTC');
export const setRequestLocale = jest.fn();

// Default export for compatibility
const mockNextIntlServer = {
  getTranslations,
  getLocale,
  getMessages,
  getNow,
  getRequestConfig,
  getTimeZone,
  setRequestLocale,
};

export default mockNextIntlServer;
