import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { getPrioritizedQueue, getStats } from '../db/database';
import { AppSettings } from '../types';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

export async function requestNotificationPermission(): Promise<boolean> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('ielts-hourly', {
      name: 'IELTS Pulse · Nhắc từ vựng mỗi giờ',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 180, 100, 180],
      lightColor: '#c2e3e1',
    });
  }
  const { status: existing } = await Notifications.getPermissionsAsync();
  if (existing === 'granted') return true;
  const { status } = await Notifications.requestPermissionsAsync();
  return status === 'granted';
}

/**
 * Schedules local OS notifications directly from the 5-tier priority queue.
 * Respects iOS's 64-pending-notification limit by scheduling up to 48 hours ahead,
 * automatically refreshed whenever the user opens the app or edits vocabulary!
 */
export async function rescheduleAllNotifications(settings: AppSettings) {
  await Notifications.cancelAllScheduledNotificationsAsync();
  if (!settings.autoNotify) return 0;

  const granted = await requestNotificationPermission();
  if (!granted) return 0;

  const start = Math.max(5, Math.min(22, settings.startHour || 7));
  const end = Math.max(start + 1, Math.min(24, settings.endHour || 24));
  const hoursPerDay = end - start + 1;

  // Schedule 2 full days ahead (~36 vocab + 2 quiz reminders <= 64 iOS cap)
  const queue = await getPrioritizedQueue(Math.max(40, hoursPerDay * 2));
  const stats = await getStats();
  if (!queue.length) return 0;

  let scheduled = 0;
  let wordIdx = 0;
  const now = new Date();

  for (let dayOffset = 0; dayOffset < 2; dayOffset++) {
    for (let h = start; h <= end; h++) {
      if (scheduled >= 60) break;
      const fireDate = new Date(now);
      fireDate.setDate(now.getDate() + dayOffset);
      fireDate.setHours(h === 24 ? 23 : h, h === 24 ? 59 : 0, 0, 0);
      if (fireDate <= now) continue;

      if (h === settings.quizStartHour) {
        const missedMsg =
          stats.missed > 0
            ? `Bạn có ${stats.missed} từ bỏ lỡ hôm nay — vào ôn & kiểm tra nhé!`
            : 'Vào làm bài trắc nghiệm khó, điền đục lỗ & đọc hiểu ngay nhé!';
        await Notifications.scheduleNotificationAsync({
          content: {
            title: `IELTS Pulse · Kiểm tra tối (${settings.quizStartHour}:00)`,
            body: missedMsg,
            data: { type: 'quiz' },
          },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: fireDate },
        });
      } else {
        const w = queue[wordIdx % queue.length];
        wordIdx++;
        const exLine = w.writingExample
          ? `\nVí dụ: "${w.writingExample}"${w.writingExampleVi ? `\nNghĩa: ${w.writingExampleVi}` : ''}`
          : '';
        await Notifications.scheduleNotificationAsync({
          content: {
            title: `${w.word} ${w.ipa} · Band ${w.band} (P${w.priority})`,
            body: `${w.meaning}${exLine}`,
            data: { type: 'word', wordId: w.id },
          },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: fireDate },
        });
      }
      scheduled++;
    }
  }
  return scheduled;
}
