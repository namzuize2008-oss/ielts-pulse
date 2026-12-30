import React, { useMemo, useRef, useState } from 'react';
import {
  Animated,
  PanResponder,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { getPalette } from '../theme';
import { DayPackSummary } from '../types';
import { formatShortDate } from '../utils/parseNoteFile';

interface Props {
  packs: DayPackSummary[];
  palette: ReturnType<typeof getPalette>;
  onReorderFuture: (orderedOldFutureDates: string[]) => void;
  onSelectWord?: (wordId: string) => void;
}

const ROW_ESTIMATE = 74;

/**
 * Daily-packed roadmap list:
 * - Today's ongoing day pack is LOCKED (cannot be dragged or moved).
 * - Future days can be long-pressed & dragged (or moved with ▲/▼) to reorder.
 *   Reordering automatically reassigns consecutive calendar dates starting tomorrow.
 */
export const DayReorderList: React.FC<Props> = ({
  packs,
  palette,
  onReorderFuture,
  onSelectWord,
}) => {
  const [expandedDate, setExpandedDate] = useState<string | null>(
    packs[0]?.scheduledDate || null
  );
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const dragY = useRef(new Animated.Value(0)).current;

  const todayPack = useMemo(() => packs.find(p => p.isLocked) || null, [packs]);
  const futurePacks = useMemo(() => packs.filter(p => !p.isLocked), [packs]);

  const moveFutureItem = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= futurePacks.length || fromIdx === toIdx) return;
    const copy = futurePacks.map(p => p.scheduledDate);
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    onReorderFuture(copy);
  };

  const makeResponder = (idx: number) =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 6,
      onPanResponderGrant: () => {
        setDraggingIdx(idx);
        dragY.setValue(0);
      },
      onPanResponderMove: (_, g) => {
        dragY.setValue(g.dy);
      },
      onPanResponderRelease: (_, g) => {
        const deltaSteps = Math.round(g.dy / ROW_ESTIMATE);
        setDraggingIdx(null);
        dragY.setValue(0);
        if (deltaSteps !== 0) {
          const targetIdx = Math.max(
            0,
            Math.min(futurePacks.length - 1, idx + deltaSteps)
          );
          if (targetIdx !== idx) {
            moveFutureItem(idx, targetIdx);
          }
        }
      },
      onPanResponderTerminate: () => {
        setDraggingIdx(null);
        dragY.setValue(0);
      },
    });

  const renderWords = (pack: DayPackSummary) => {
    if (expandedDate !== pack.scheduledDate) return null;
    return (
      <View style={[styles.wordList, { borderTopColor: palette.border }]}>
        {pack.words.map(w => (
          <TouchableOpacity
            key={w.id}
            style={styles.wordRow}
            activeOpacity={0.75}
            onPress={() => onSelectWord?.(w.id)}
          >
            <View
              style={[
                styles.hourBadge,
                { backgroundColor: palette.accent + '55', borderColor: palette.border },
              ]}
            >
              <Text style={[styles.hourText, { color: palette.ink }]}>
                {w.scheduledHour && w.scheduledHour > 0
                  ? `${String(w.scheduledHour).padStart(2, '0')}:00`
                  : 'Tự xếp'}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.wordName, { color: palette.ink }]}>
                {w.word}{' '}
                <Text style={[styles.bandTag, { color: palette.inkMuted }]}>
                  B{w.band}
                </Text>
              </Text>
              <Text
                style={[styles.wordMeaning, { color: palette.inkMuted }]}
                numberOfLines={1}
              >
                {w.meaning}
              </Text>
            </View>
          </TouchableOpacity>
        ))}
      </View>
    );
  };

  if (!packs.length) return null;

  return (
    <View style={styles.wrap}>
      <Text style={[styles.sectionTitle, { color: palette.ink }]}>
        📦 Lộ trình đóng gói theo ngày
      </Text>
      <Text style={[styles.hint, { color: palette.inkMuted }]}>
        Hôm nay đang diễn ra nên bị khóa. Nhấn giữ nút ☰ để kéo thả (hoặc bấm ▲/▼) đổi thứ tự các ngày tới — app sẽ tự xếp lại ngày liên tiếp.
      </Text>

      {todayPack && (
        <View
          style={[
            styles.card,
            {
              backgroundColor: palette.card,
              borderColor: palette.border,
              borderLeftColor: palette.accent,
              borderLeftWidth: 5,
            },
          ]}
        >
          <TouchableOpacity
            style={styles.cardHeader}
            activeOpacity={0.8}
            onPress={() =>
              setExpandedDate(
                expandedDate === todayPack.scheduledDate ? null : todayPack.scheduledDate
              )
            }
          >
            <View style={[styles.lockBadge, { backgroundColor: palette.subtle }]}>
              <Text style={{ fontSize: 13 }}>🔒</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.dayTitle, { color: palette.ink }]}>
                {formatShortDate(todayPack.scheduledDate)} · {todayPack.scheduledDate.slice(5)}
              </Text>
              <Text style={[styles.daySub, { color: palette.inkMuted }]}>
                Đang diễn ra (không thể đổi) · {todayPack.words.length} từ
              </Text>
            </View>
            <Text style={{ color: palette.inkMuted, fontSize: 13, fontWeight: '700' }}>
              {expandedDate === todayPack.scheduledDate ? '▾' : '▸'}
            </Text>
          </TouchableOpacity>
          {renderWords(todayPack)}
        </View>
      )}

      {futurePacks.map((pack, idx) => {
        const isDragging = draggingIdx === idx;
        const responder = makeResponder(idx);
        const transformStyle = isDragging
          ? { transform: [{ translateY: dragY }, { scale: 1.02 }], zIndex: 20 }
          : undefined;

        return (
          <Animated.View
            key={pack.scheduledDate}
            style={[
              styles.card,
              {
                backgroundColor: palette.card,
                borderColor: isDragging ? palette.ink : palette.border,
              },
              transformStyle,
            ]}
          >
            <View style={styles.cardHeader}>
              <View
                {...responder.panHandlers}
                style={[styles.dragHandle, { backgroundColor: palette.subtle }]}
              >
                <Text style={[styles.dragIcon, { color: palette.ink }]}>☰</Text>
              </View>

              <TouchableOpacity
                style={{ flex: 1 }}
                activeOpacity={0.8}
                onPress={() =>
                  setExpandedDate(
                    expandedDate === pack.scheduledDate ? null : pack.scheduledDate
                  )
                }
              >
                <Text style={[styles.dayTitle, { color: palette.ink }]}>
                  Ngày {idx + 2} · {formatShortDate(pack.scheduledDate)} ({pack.scheduledDate.slice(8)}/{pack.scheduledDate.slice(5, 7)})
                </Text>
                <Text style={[styles.daySub, { color: palette.inkMuted }]}>
                  {pack.words.length} từ · Band {pack.words[0]?.band || '—'} ưu tiên
                </Text>
              </TouchableOpacity>

              <View style={styles.arrowCol}>
                <TouchableOpacity
                  disabled={idx === 0}
                  onPress={() => moveFutureItem(idx, idx - 1)}
                  style={[styles.arrowBtn, idx === 0 && { opacity: 0.25 }]}
                >
                  <Text style={{ fontSize: 11, color: palette.ink }}>▲</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={idx === futurePacks.length - 1}
                  onPress={() => moveFutureItem(idx, idx + 1)}
                  style={[
                    styles.arrowBtn,
                    idx === futurePacks.length - 1 && { opacity: 0.25 },
                  ]}
                >
                  <Text style={{ fontSize: 11, color: palette.ink }}>▼</Text>
                </TouchableOpacity>
              </View>
            </View>
            {renderWords(pack)}
          </Animated.View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { marginTop: 14, gap: 8 },
  sectionTitle: { fontSize: 16, fontWeight: '800' },
  hint: { fontSize: 12, lineHeight: 17, marginBottom: 4 },
  card: {
    borderWidth: 2,
    borderRadius: 14,
    overflow: 'hidden',
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 10,
    gap: 10,
  },
  lockBadge: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dragHandle: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dragIcon: { fontSize: 16, fontWeight: '800' },
  dayTitle: { fontSize: 14, fontWeight: '800' },
  daySub: { fontSize: 12, marginTop: 1 },
  arrowCol: { flexDirection: 'column', gap: 2 },
  arrowBtn: { paddingHorizontal: 8, paddingVertical: 2 },
  wordList: { borderTopWidth: 1, paddingHorizontal: 10, paddingVertical: 8, gap: 6 },
  wordRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  hourBadge: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 3,
    minWidth: 54,
    alignItems: 'center',
  },
  hourText: { fontSize: 11, fontWeight: '700' },
  wordName: { fontSize: 13.5, fontWeight: '800' },
  bandTag: { fontSize: 11, fontWeight: '600' },
  wordMeaning: { fontSize: 12 },
});
