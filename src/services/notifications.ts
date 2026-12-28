import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { getPrioritizedQueue, getStats } from '../db/database';
import { AppSettings } from '../types';

const ANDROID_CHANNEL_ID = 'ielts-hourly';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

export async function requestNotificationPermission(): Promise<boolean> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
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

export async function getScheduledCount(): Promise<number> {
  const items = await Notifications.getAllScheduledNotificationsAsync();
  return items.length;
}

export async function sendTestNotification(): Promise<{ ok: boolean; message: string }> {
  try {
    const granted = await requestNotificationPermission();
    if (!granted) {
      return { ok: false, message: 'Chưa có quyền thông báo trên máy.' };
    }
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'IELTS Pulse · Test thông báo',
        body: 'Hoạt động tốt rồi! Ví dụ: "Consistent daily practice builds lasting fluency."',
        data: { type: 'test' },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        seconds: 5,
        repeats: false,
        ...(Platform.OS === 'android' ? { channelId: ANDROID_CHANNEL_ID } : {}),
      },
    });
    const pending = await getScheduledCount();
    return { ok: true, message: `Đã hẹn nổ sau 5 giây! (Hiện có ${pending} lịch trong máy)` };
  } catch (e: any) {
    return { ok: false, message: `Lỗi: ${e?.message || String(e)}` };
  }
}

export async function rescheduleAllNotifications(settings: AppSettings) {
  await Notifications.cancelAllScheduledNotificationsAsync();
  if (!settings.autoNotify) return 0;

  const granted = await requestNotificationPermission();
  if (!granted) return 0;

  const start = Math.max(5, Math.min(22, settings.startHour || 7));
  const end = Math.max(start + 1, Math.min(24, settings.endHour || 24));
  const hoursPerDay = end - start + 1;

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

      const trigger = {
        type: Notifications.SchedulableTriggerInputTypes.DATE as const,
        date: fireDate,
        ...(Platform.OS === 'android' ? { channelId: ANDROID_CHANNEL_ID } : {}),
      };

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
          trigger,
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
          trigger,
        });
      }
      scheduled++;
    }
  }
  return scheduled;
}
