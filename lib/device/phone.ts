import { requireOptionalNativeModule } from 'expo';
import type { CalendarEvent, CallEntry, Contact, InstalledApp, Message } from '@/lib/device/phoneSpeech';

/** See modules/expo-jarvis-phone. Null on web and in APKs built before it existed. */
interface ExpoJarvisPhoneNativeModule {
  hasPermission(permission: string): boolean;
  findContacts(query: string, limit: number): Promise<Contact[]>;
  /** Opens the dialler with the number filled in; never places the call. */
  placeCall(number: string): 'dialer';
  recentMessages(limit: number): Promise<Message[]>;
  recentCalls(limit: number): Promise<CallEntry[]>;
  calendarEvents(startMs: number, endMs: number, limit: number): Promise<CalendarEvent[]>;
  addCalendarEvent(title: string, startMs: number, endMs: number): boolean;
  installedApps(): Promise<InstalledApp[]>;
  openApp(packageName: string): boolean;
  /** Copies the text and hands it to one app. Older APKs lack it. */
  askApp?(packageName: string, text: string): 'shared' | 'opened' | 'unavailable';
  clipboardText?(): string | null;
  /** Hands a timer to the Clock app. Older APKs lack it, hence optional. */
  setTimer?(seconds: number, message: string): 'dispatched' | 'no-clock-app' | 'invalid' | 'unavailable';
  setAlarm?(hour: number, minute: number, message: string): 'dispatched' | 'no-clock-app' | 'invalid' | 'unavailable';
  showTimers?(): boolean;
  /** Why Android ended the previous run. Older APKs lack it. */
  lastExit?(): ProcessExit | null;
}

/** Android's own record of how the previous JARVIS process ended. */
export interface ProcessExit {
  /** Epoch ms. */
  at: number;
  reason: string;
  status: number;
  description: string;
  pssKb: number;
  /** Java stack or readable native trace; empty when Android kept none. */
  stack: string;
}

const native = requireOptionalNativeModule<ExpoJarvisPhoneNativeModule>('ExpoJarvisPhone');

export function phone(): ExpoJarvisPhoneNativeModule {
  if (!native) throw new Error('PHONE_ACCESS_UNAVAILABLE');
  return native;
}

export function lastExit(): ProcessExit | null {
  try {
    return native?.lastExit?.() ?? null;
  } catch {
    return null;
  }
}

export function isPhoneAccessSupported(): boolean {
  return native !== null;
}
