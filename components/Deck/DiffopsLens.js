// The DIFFOPS lens.
//
// One hold on the DIFFOPS key draws this where the disc sits: the evidence
// cards, the pulse grid and the takes. It is a lens, not a screen and not a
// modal — the deck stays mounted around it, the tape keeps playing, and with the
// lens closed nothing of it exists in the tree at all.
//
// It takes the disc's exact box rather than its own slice of the column, so the
// wheel is not squeezed, the timeline and the transport do not move, and the
// keys under the disc stay where the hand left them.
//
// The three panes are the positions of one switch: CARDS · PULSE · TAKES. They
// are never open on arrival.
//
// Everything is memoised on snapped inputs: the deck re-renders twenty times a
// second while the tape runs, and a readout has no business rebuilding at that
// rate. The grid steps once per beat; the cards twice a second.
import React, { useMemo, useState } from 'react';
import { View, Pressable, ScrollView, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import EngravedText from '../EngravedText';
import { useTheme } from '../../ui/theme';
import { glassStroke } from '../../ui/glass';
import { evidenceCards, pulseGrid, takeRows } from '../../lib/lens';
import { arrivalCard } from '../../lib/cardLink';

const TABS = [
  { key: 'cards', label: 'CARDS' },
  { key: 'pulse', label: 'PULSE' },
  { key: 'takes', label: 'TAKES' },
];

const toneColor = (t, tone) => (tone === 'hot' ? t.danger : tone === 'warn' ? t.warning : tone === 'quiet' ? t.textMuted : t.text);

function DiffopsLens({
  width = 300,
  height = 300,
  onClose,
  tracks = [],
  session = null,
  // `pos` is snapped to half a second and `beatPos` to the beat by the deck, so
  // these are stable numbers rather than a value that changes every frame.
  pos = 0,
  beatPos = 0,
  mode = 'stop',
  bpm = 96,
  semis = 0,
  speed = 1,
  tempoOn = false,
  loopIn = null,
  loopOut = null,
  audioChecked = false,
  takeReady = null,
  // The card the deck was opened with, or null. It is a read of the Worker, not
  // evidence about the tape, so it sits above the cards and says its own state.
  arrival = null,
}) {
  const t = useTheme();
  const [tab, setTab] = useState('cards');

  // Two cards across the box it inherited from the disc: the whole card has to
  // read without a sideways swipe on a phone. The 22 is the box's own padding and
  // the gap between the pair, and the last 2 is the pair's borders — without it
  // the two came 2px over and the strip fell back to one card per row.
  const cardW = Math.max(120, Math.floor((width - 22) / 2) - 1);

  // The take list is shared by two panes, so it is built once per take change —
  // not once per pane per frame.
  const rows = useMemo(() => takeRows({ tracks, audioChecked, takeReady }), [tracks, audioChecked, takeReady]);
  const cards = useMemo(
    () => evidenceCards({ session, tracks, rows, pos, mode, bpm, semis, speed, tempoOn, loopIn, loopOut, audioChecked }),
    [session, tracks, rows, pos, mode, bpm, semis, speed, tempoOn, loopIn, loopOut, audioChecked]
  );
  const grid = useMemo(() => pulseGrid({ tracks, pos: beatPos, bpm, columns: 12 }), [tracks, beatPos, bpm]);
  const arrived = useMemo(() => (arrival ? arrivalCard(arrival) : null), [arrival]);
  // The arriving card leads the strip, and is counted like the cards it leads:
  // the panel says what it is showing rather than what it hoped to show.
  const shown = arrived ? [arrived, ...cards] : cards;

  const pick = (key) => {
    Haptics.selectionAsync().catch(() => {});
    setTab(key);
  };

  const headLine =
    tab === 'pulse'
      ? grid.sounding + '/' + grid.columns + ' BEATS SOUNDED'
      : tab === 'takes'
        ? rows.length + (rows.length === 1 ? ' TAKE' : ' TAKES')
        : shown.length + ' CARDS';

  return (
    <View style={[s.wrap, { width, height, borderColor: glassStroke }]}>
      {/* The switch: one lamp, one word, three positions. */}
      <View style={s.head}>
        <View style={[s.lamp, { backgroundColor: t.accent, shadowColor: t.accent }]} />
        <EngravedText size={8} color={t.text}>DIFFOPS</EngravedText>
        <View style={s.tabs}>
          {TABS.map((x) => {
            const on = tab === x.key;
            return (
              <Pressable
                key={x.key}
                onPress={() => pick(x.key)}
                hitSlop={6}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={'Diffops ' + x.label.toLowerCase()}
                style={[s.tab, { borderColor: on ? t.accent : 'rgba(255,255,255,0.14)', backgroundColor: on ? t.accent : 'transparent' }]}
              >
                <Text
                  style={[
                    t.font.caption,
                    { fontSize: 8, lineHeight: 11, letterSpacing: 1, textTransform: 'uppercase', color: on ? t.onAccent : t.textMuted },
                  ]}
                >
                  {x.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <EngravedText size={7} color={t.textMuted}>{headLine}</EngravedText>
        <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close diffops" style={s.close}>
          <Ionicons name="close" size={13} color={t.textMuted} />
        </Pressable>
      </View>

      {tab === 'cards' ? (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.cardStrip}>
          {shown.map((c) => (
            <View key={c.key} style={[s.card, { width: c.full ? '100%' : cardW, borderColor: c.tone === 'plain' ? 'rgba(255,255,255,0.12)' : toneColor(t, c.tone) }]}>
              <View style={s.cardHead}>
                <View style={[s.cardLamp, { backgroundColor: c.tone === 'plain' ? 'rgba(255,255,255,0.35)' : toneColor(t, c.tone) }]} />
                <EngravedText size={8} color={toneColor(t, c.tone)}>{c.title}</EngravedText>
              </View>
              {c.rows.map((r, i) => (
                <EngravedText
                  key={i}
                  size={8}
                  numberOfLines={2}
                  color={r.tone ? toneColor(t, r.tone) : t.text}
                  style={s.cardRow}
                >
                  {r.text}
                </EngravedText>
              ))}
            </View>
          ))}
        </ScrollView>
      ) : null}

      {tab === 'pulse' ? (
        <View style={s.pulse}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={s.pulseRow}>
              <EngravedText size={7} color={t.textMuted} style={s.pulseLabel}>{'0' + (i + 1)}</EngravedText>
              {grid.rows[i].map((v, c) => (
                <View
                  key={c}
                  style={[
                    s.cell,
                    {
                      backgroundColor: v === 1 ? t.accent : v > 0 ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.07)',
                      borderColor: c === grid.columns - 1 ? t.text : 'transparent',
                    },
                  ]}
                />
              ))}
            </View>
          ))}
          <EngravedText size={8} color={t.textMuted} style={s.pulseFoot}>
            {(grid.atHead.length
              ? 'TRK ' + grid.atHead.map((i) => '0' + (i + 1)).join(' + ') + ' AT THE HEAD'
              : 'SILENCE AT THE HEAD') + ' · ONE CELL PER BEAT'}
          </EngravedText>
          <EngravedText size={7} color={'rgba(255,255,255,0.3)'} style={s.pulseFoot}>
            NOTICES ONLY · NO VERDICT
          </EngravedText>
        </View>
      ) : null}

      {tab === 'takes' ? (
        <ScrollView contentContainerStyle={s.takeStrip} showsVerticalScrollIndicator={false}>
          {rows.length === 0 ? (
            <EngravedText size={9} color={t.textMuted} style={{ paddingVertical: 8 }}>NO TAKES ON THE TAPE YET</EngravedText>
          ) : (
            rows.map((r) => (
              <View key={r.key} style={[s.takeRow, { borderLeftColor: r.active ? t.accent : 'rgba(255,255,255,0.10)' }]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <EngravedText size={9} color={r.flagged ? t.warning : t.text} numberOfLines={1}>
                    {'TRK 0' + (r.track + 1) + ' · TAKE ' + r.n}
                  </EngravedText>
                  <EngravedText size={7} color={t.textMuted} numberOfLines={1}>{r.span}</EngravedText>
                </View>
                <EngravedText
                  size={7}
                  color={r.status === 'ACTIVE' ? t.accent : r.flagged ? t.warning : t.textMuted}
                >
                  {r.status}
                </EngravedText>
              </View>
            ))
          )}
        </ScrollView>
      ) : null}
    </View>
  );
}

// The deck re-renders on every transport tick. With every prop either stable or
// snapped, this memo keeps the lens out of that loop entirely.
export default React.memo(DiffopsLens);

const s = StyleSheet.create({
  wrap: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    // Solid, not glass: this sits over a turned metal face that is still turning.
    // A translucent panel would let the rim and the grip band read through the text.
    backgroundColor: '#0B0D11',
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, height: 26 },
  lamp: { width: 5, height: 5, borderRadius: 3, shadowOpacity: 0.9, shadowRadius: 5, shadowOffset: { width: 0, height: 0 } },
  tabs: { flexDirection: 'row', gap: 4, flex: 1 },
  tab: { minHeight: 18, paddingHorizontal: 6, borderRadius: 3, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  close: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },

  cardStrip: { flexDirection: 'row', flexWrap: 'wrap', flexGrow: 1, alignContent: 'center', paddingHorizontal: 8, paddingVertical: 6, gap: 6 },
  card: {
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 6,
    backgroundColor: 'rgba(255,255,255,0.03)',
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 4 },
  cardLamp: { width: 4, height: 4, borderRadius: 2 },
  cardRow: { marginTop: 2 },

  pulse: { flex: 1, paddingHorizontal: 10, paddingBottom: 6, justifyContent: 'center' },
  pulseRow: { flexDirection: 'row', alignItems: 'center', gap: 3, marginBottom: 4 },
  pulseLabel: { width: 22 },
  cell: { flex: 1, height: 12, borderRadius: 2, borderWidth: 1 },
  pulseFoot: { marginTop: 4 },

  takeStrip: { paddingHorizontal: 8, paddingBottom: 8 },
  takeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
    paddingLeft: 6,
    borderLeftWidth: 2,
    marginBottom: 2,
  },
});
