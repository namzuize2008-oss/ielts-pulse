import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import {
  clearExpiredPins,
  getPinnedWordsForDate,
  getScheduledDayPacks,
  getWordsForDate,
} from '../db/database';
import { AppSettings, VocabWord } from '../types';
import { addDaysToDateKey, getLocalDateKey } from '../utils/parseNoteFile';
import {
  refreshNativeWidget,
  syncWidgetData,
  WidgetWordEntry,
  wordToWidgetEntry,
} from './widgetBridge';

const HOURLY_CHANNEL_ID = 'ielts-hourly';
const PINNED_CHANNEL_ID = 'ielts-pinned';
const PASTEL_ACCENT = '#c2e3e1';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

export async function requestNotificationPermission(): Promise<boolean> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(HOURLY_CHANNEL_ID, {
      name: 'IELTS Pulse · Nhắc từ vựng mỗi giờ',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 160, 90, 160],
      lightColor: PASTEL_ACCENT,
    });
    await Notifications.setNotificationChannelAsync(PINNED_CHANNEL_ID, {
      name: 'IELTS Pulse · Từ ghim ôn lại cả ngày',
      importance: Notifications.AndroidImportance.LOW,
      enableVibrate: false,
      sound: null,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
  }
  const { status: existing } = await Notifications.getPermissionsAsync();
  if (existing === 'granted') return true;
  const { status } = await Notifications.requestPermissionsAsync();
  return status === 'granted';
}

export async function getScheduledCount(): Promise<number> {
  const items = await Notifications.getAllScheduledNotificationsAsync();
  return items.length;
}

/**
 * Builds the exact hourly slot map for one day's word pack:
 * - Words with an explicit `scheduledHour` (from note file) claim their exact hour first.
 * - Words without an explicit hour fill remaining open hours in order (band desc).
 */
export function buildDailyWidgetEntries(
  words: VocabWord[],
  startHour: number,
  endHour: number,
  quizStartHour: number
): WidgetWordEntry[] {
  if (!words.length) return [];

  const slotted = new Map<number, VocabWord>();
  const remaining: VocabWord[] = [];

  for (const w of words) {
    const h = Number(w.scheduledHour || 0);
    if (h >= startHour && h <= endHour && h !== quizStartHour && !slotted.has(h)) {
      slotted.set(h, w);
    } else {
      remaining.push(w);
    }
  }

  const entries: WidgetWordEntry[] = [];
  let remIdx = 0;
  // If every word had an explicit hour, only show those scheduled slots cleanly;
  // otherwise fill open hours from remaining words (and stop cleanly once assigned).
  const hasExplicitOnly = remaining.length === 0 && slotted.size > 0;

  for (let h = startHour; h <= endHour; h++) {
    if (h === quizStartHour) continue;
    const explicit = slotted.get(h);
    if (explicit) {
      entries.push(wordToWidgetEntry(h === 24 ? 23 : h, explicit, false));
    } else if (!hasExplicitOnly && remaining.length > 0) {
      const w = remaining[remIdx % remaining.length];
      remIdx++;
      entries.push(wordToWidgetEntry(h === 24 ? 23 : h, w, false));
    }
  }
  return entries;
}

export async function sendTestNotification(): Promise<{ ok: boolean; message: string }> {
  try {
    const granted = await requestNotificationPermission();
    if (!granted) {
      return { ok: false, message: 'Chưa có quyền thông báo trên máy.' };
    }
    const today = getLocalDateKey();
    const list = await getWordsForDate(today, 1);
    const sample = list[0];

    const title = sample ? `${sample.word}  ${sample.ipa}` : 'IELTS Pulse · Test';
    const subtitle = sample
      ? `Band ${sample.band} · ${sample.topic}`
      : 'Chạm để mở thẻ Flashcard pastel';
    const body = sample
      ? `📖 ${sample.meaning}\n✍️ "${sample.writingExample}"${
          sample.writingExampleVi ? `\n🇻🇳 ${sample.writingExampleVi}` : ''
        }`
      : 'Thông báo hoạt động tốt! Chạm vào để mở thẻ Flashcard.';

    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        subtitle,
        body,
        color: PASTEL_ACCENT,
        data: { type: 'test', wordId: sample?.id },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        seconds: 5,
        repeats: false,
        ...(Platform.OS === 'android' ? { channelId: HOURLY_CHANNEL_ID } : {}),
      },
    });
    const pending = await getScheduledCount();
    return {
      ok: true,
      message: `Đã hẹn nổ sau 5 giây! Chạm vào thông báo để mở thẻ pastel. (Hiện có ${pending} lịch trong máy)`,
    };
  } catch (e: any) {
    return { ok: false, message: `Lỗi: ${e?.message || String(e)}` };
  }
}

export async function syncPinnedNotifications(todayKey: string = getLocalDateKey(), startHour = 7) {
  const granted = await requestNotificationPermission();
  if (!granted) return 0;

  await clearExpiredPins(todayKey);

  // Dismiss only previous pinned notifications (shown now or queued for tomorrow)
  const presented = await Notifications.getPresentedNotificationsAsync();
  for (const n of presented) {
    const data = n.request.content.data as any;
    if (data?.type === 'pinned') {
      await Notifications.dismissNotificationAsync(n.request.identifier).catch(() => {});
    }
  }
  const queued = await Notifications.getAllScheduledNotificationsAsync();
  for (const n of queued) {
    if ((n.content.data as any)?.type === 'pinned') {
      await Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => {});
    }
  }

  const tomorrowKey = addDaysToDateKey(todayKey, 1);
  const [y, m, d] = tomorrowKey.split('-').map(Number);
  const tomorrowStart = new Date(y, m - 1, d, startHour, 0, 0, 0);

  // Today's pins appear now; tomorrow's pins are queued so they show even if the app stays closed.
  let shown = 0;
  for (const dateKey of [todayKey, tomorrowKey]) {
    const pinned = await getPinnedWordsForDate(dateKey);
    // Show up to 5 individual sticky notifications cleanly so the shade stays readable
    for (const w of pinned.slice(0, 5)) {
      const exLine = w.writingExample
        ? `\n✍️ "${w.writingExample}"${w.writingExampleVi ? `\n🇻🇳 ${w.writingExampleVi}` : ''}`
        : '';
      await Notifications.scheduleNotificationAsync({
        identifier: `pinned-${dateKey}-${w.id}`,
        content: {
          title: `📌 Ghim ôn lại · ${w.word} ${w.ipa}`,
          subtitle: `Band ${w.band} · ${w.topic} (không đẩy lịch mới)`,
          body: `📖 ${w.meaning}${exLine}`,
          color: '#f2c4c4',
          sticky: true,
          autoDismiss: false,
          data: { type: 'pinned', wordId: w.id },
        },
        trigger:
          dateKey === todayKey
            ? Platform.OS === 'android'
              ? { channelId: PINNED_CHANNEL_ID }
              : null
            : {
                type: Notifications.SchedulableTriggerInputTypes.DATE as const,
                date: tomorrowStart,
                ...(Platform.OS === 'android' ? { channelId: PINNED_CHANNEL_ID } : {}),
              },
      });
      shown++;
    }
  }
  return shown;
}

/**
 * Schedules notifications strictly from each day's packed deck (`scheduledDate` + `scheduledHour`).
 * Mirrors up to 4+ upcoming days straight into the Home Screen Widget and refreshes it immediately.
 */
export async function rescheduleAllNotifications(settings: AppSettings) {
  await Notifications.cancelAllScheduledNotificationsAsync();

  const start = Math.max(5, Math.min(22, settings.startHour || 7));
  const end = Math.max(start + 1, Math.min(24, settings.endHour || 24));
  const now = new Date();
  const todayKey = getLocalDateKey(now);

  // Sync today + all upcoming packed days into the Android widget
  const widgetDays: Record<string, WidgetWordEntry[]> = {};
  const packs = await getScheduledDayPacks(todayKey);
  for (const p of packs.slice(0, 14)) {
    widgetDays[p.scheduledDate] = buildDailyWidgetEntries(p.words, start, end, settings.quizStartHour);
  }
  if (!widgetDays[todayKey]) {
    const todayFallback = await getWordsForDate(todayKey, end - start + 1);
    if (todayFallback.length) {
      widgetDays[todayKey] = buildDailyWidgetEntries(todayFallback, start, end, settings.quizStartHour);
    }
  }

  await syncWidgetData(settings, widgetDays);
  await refreshNativeWidget();
  await syncPinnedNotifications(todayKey, start).catch(() => {});

  if (!settings.autoNotify) return 0;

  const granted = await requestNotificationPermission();
  if (!granted) return 0;

  const tomorrowKey = addDaysToDateKey(todayKey, 1);
  const scheduleDates = [todayKey, tomorrowKey];
  let scheduled = 0;

  for (let dayOffset = 0; dayOffset < scheduleDates.length; dayOffset++) {
    const dateKey = scheduleDates[dayOffset];
    const entries = widgetDays[dateKey] || [];

    for (const entry of entries) {
      if (scheduled >= 60) break;
      const fireDate = new Date(now);
      fireDate.setDate(now.getDate() + dayOffset);
      fireDate.setHours(entry.hour, 0, 0, 0);
      if (fireDate <= now) continue;

      const exLine = entry.writingExample
        ? `\n✍️ "${entry.writingExample}"${entry.writingExampleVi ? `\n🇻🇳 ${entry.writingExampleVi}` : ''}`
        : '';
      await Notifications.scheduleNotificationAsync({
        content: {
          title: `${entry.word}  ${entry.ipa}`,
          subtitle: `Band ${entry.band} · ${entry.topic}`,
          body: `📖 ${entry.meaning}${exLine}`,
          color: PASTEL_ACCENT,
          data: { type: 'word', wordId: entry.id, hour: entry.hour },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE as const,
          date: fireDate,
          ...(Platform.OS === 'android' ? { channelId: HOURLY_CHANNEL_ID } : {}),
        },
      });
      scheduled++;
    }

    // Nightly Tinder swipe reminder
    const quizDate = new Date(now);
    quizDate.setDate(now.getDate() + dayOffset);
    quizDate.setHours(settings.quizStartHour === 24 ? 23 : settings.quizStartHour, settings.quizStartHour === 24 ? 59 : 0, 0, 0);
    if (quizDate > now && scheduled < 60) {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: '🌙 IELTS Pulse · Quẹt thẻ & Kiểm tra tối',
          subtitle: `Lịch ${settings.quizStartHour}:00`,
          body: `📝 Đã đến giờ quẹt thẻ ${entries.length} từ hôm nay (Quẹt trái để ghim học lại ngày mai, không đẩy lịch mới!).`,
          color: PASTEL_ACCENT,
          data: { type: 'quiz' },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE as const,
          date: quizDate,
          ...(Platform.OS === 'android' ? { channelId: HOURLY_CHANNEL_ID } : {}),
        },
      });
      scheduled++;
    }
  }
  return scheduled;
}
