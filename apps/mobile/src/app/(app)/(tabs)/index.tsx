import { Ionicons } from "@expo/vector-icons";
import { formatMoney } from "@splitter/core";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import Animated from "react-native-reanimated";

import { DayHeader, FeedRow } from "../../../features/rows.tsx";
import { pullInbox, reconcileRemovedGroups } from "../../../lib/actions.ts";
import { useOnline } from "../../../lib/api.ts";
import {
  monthKey,
  monthLabel,
  monthRange,
  shiftMonth,
  startOfDay,
} from "../../../lib/dates.ts";
import { useHub } from "../../../lib/hub.tsx";
import { usePrefs } from "../../../lib/prefs.ts";
import {
  budgets$,
  profile$,
  useBalanceTotals,
  useFeed,
  useMonthSpend,
} from "../../../lib/spend.ts";
import { useUserStore } from "../../../lib/stores.ts";
import { fonts, radius, useTheme } from "../../../theme/index.tsx";
import { Mark } from "../../../ui/art.tsx";
import { useAsideColumn, useDesktopPage } from "../../../ui/desktop.tsx";
import { ListScreen, Money, toast } from "../../../ui/layout.tsx";
import { fadeBody, rise } from "../../../ui/motion.ts";
import {
  Avatar,
  Button,
  Empty,
  SectionHeader,
  Tap,
  Text,
} from "../../../ui/primitives.tsx";

/** Money across groups, as a compact tile under the hero. Opens Groups. */
const BalanceTile = ({
  label,
  amount,
  note,
  highlight,
}: {
  label: string;
  amount?: number;
  note?: string;
  highlight?: boolean;
}) => {
  const t = useTheme();
  return (
    <Tap
      onPress={() => router.push("/groups")}
      haptic="none"
      scaleTo={0.97}
      accessibilityLabel={label}
      containerStyle={{ flex: 1 }}
      style={{
        padding: 14,
        gap: 4,
        borderRadius: radius.lg,
        backgroundColor: t.surface,
      }}
    >
      <Text variant="caption" tone="secondary">
        {label}
      </Text>
      {amount !== undefined ? (
        <Money
          amount={amount}
          variant="subheading"
          tone={highlight ? "accent" : "primary"}
        />
      ) : null}
      {note ? (
        <Text variant="label" tone="secondary">
          {note}
        </Text>
      ) : null}
    </Tap>
  );
};

/** Shades of the key colour for the breakdown bar, strongest first. */
const SHADES = ["FF", "B8", "85", "5C", "3D"];
/** Alpha for row i of n: the phone's five fixed steps, or an even fade for a longer list. */
const shade = (i: number, n: number) =>
  n <= SHADES.length
    ? SHADES[i]!
    : Math.round(255 - (i / (n - 1)) * (255 - 0x30))
        .toString(16)
        .padStart(2, "0")
        .toUpperCase();
const MAX_ROWS = 4;

export default function Home() {
  const t = useTheme();
  const desktop = useDesktopPage();
  const userStore = useUserStore();
  const profile = userStore.useQuery(profile$);
  const totals = useBalanceTotals();
  const thisMonth = monthKey(Date.now());
  const [month, setMonth] = useState(thisMonth);
  const isCurrent = month === thisMonth;
  const spend = useMonthSpend(month);
  const budgets = userStore.useQuery(budgets$);
  const prev = useMonthSpend(shiftMonth(month, -1));
  const feed = useFeed();
  const groupCount = useHub((s) => Object.keys(s.groups).length);
  const online = useOnline((s) => s.online);
  const hide = usePrefs((s) => s.hideAmounts);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    try {
      reconcileRemovedGroups().catch(() => {});
      const n = await pullInbox();
      if (n > 0)
        toast(`${n} new transaction${n === 1 ? "" : "s"} from your mail`);
    } catch (e) {
      toast((e as Error).message, "alert-circle");
    } finally {
      setRefreshing(false);
    }
  };

  // same number of days last month, so the comparison is fair mid-month
  const body = useMemo(() => {
    const days = isCurrent ? new Date().getDate() : prev.byDay.length;
    const prevSoFar = prev.byDay.slice(0, days).reduce((s, v) => s + v, 0);
    if (!prevSoFar || !spend.total) return null;
    const pct = Math.round(((spend.total - prevSoFar) / prevSoFar) * 100);
    const prevName = monthLabel(shiftMonth(month, -1)).split(" ")[0];
    const when = isCurrent ? `this point in ${prevName}` : prevName;
    return pct === 0
      ? `Same as ${when}`
      : `${Math.abs(pct)}% ${pct > 0 ? "more" : "less"} than ${when}`;
  }, [spend.total, prev.byDay, month, isCurrent]);

  const monthFeed = useMemo(() => {
    const { start, end } = monthRange(month);
    return feed.filter((i) => i.at >= start && i.at < end);
  }, [feed, month]);

  const rows = useMemo(() => {
    const out: (
      | { kind: "day"; at: number; key: string }
      | { kind: "item"; item: (typeof feed)[number]; key: string }
    )[] = [];
    let last = -1;
    for (const item of monthFeed) {
      const d = startOfDay(item.at);
      if (d !== last) out.push({ kind: "day", at: d, key: `d${d}` });
      last = d;
      out.push({ kind: "item", item, key: item.key });
    }
    return out;
  }, [monthFeed]);

  const monthName = monthLabel(month).split(" ")[0];
  const spendCount = monthFeed.filter((i) => i.counts).length;
  // top categories, the rest folded into one row
  const asideShown = useAsideColumn() && desktop;
  // the side panel has room for every category; the phone folds the tail into "N more"
  const maxRows = asideShown ? 12 : MAX_ROWS;
  const breakdown = useMemo(() => {
    const cats = spend.categories.filter((c) => c.amount > 0);
    if (cats.length <= maxRows + 1)
      return cats.map((c) => ({ id: c.id, label: c.label, amount: c.amount }));
    const rest = cats.slice(maxRows);
    return [
      ...cats
        .slice(0, maxRows)
        .map((c) => ({ id: c.id, label: c.label, amount: c.amount })),
      {
        id: "more",
        label: `${rest.length} more`,
        amount: rest.reduce((n, c) => n + c.amount, 0),
      },
    ];
  }, [spend.categories, maxRows]);
  const oldest = feed.length ? monthKey(feed[feed.length - 1]!.at) : thisMonth;
  const go = (delta: number) => {
    setMonth((m) => shiftMonth(m, delta));
  };

  const summary = (
    <>
          {/* balances across groups */}
          {groupCount > 0 ? (
            <Animated.View
              entering={fadeBody(900)}
              style={{ flexDirection: "row", gap: 10, marginTop: 28 }}
            >
              {totals.owed === 0 && totals.owe === 0 ? (
                <BalanceTile
                  label="All settled"
                  note={`Nobody owes anything across ${groupCount} group${groupCount === 1 ? "" : "s"}`}
                />
              ) : (
                <>
                  {totals.owed > 0 ? (
                    <BalanceTile
                      label="To get back"
                      amount={totals.owed}
                      highlight
                    />
                  ) : null}
                  {totals.owe > 0 ? (
                    <BalanceTile label="To pay back" amount={totals.owe} />
                  ) : null}
                </>
              )}
            </Animated.View>
          ) : null}

          {/* where the month went: one stacked bar and a short list */}
          {breakdown.length ? (
            <>
              <SectionHeader
                title="Breakdown"
                action="Budgets"
                onAction={() => router.push("/budgets")}
              />
              <View
                style={{
                  flexDirection: "row",
                  height: 10,
                  gap: 2,
                  borderRadius: 5,
                  overflow: "hidden",
                }}
              >
                {breakdown.map((c, i) => (
                  <View
                    key={c.id}
                    style={{
                      flex: c.amount,
                      backgroundColor: `${t.accent}${shade(i, breakdown.length)}`,
                    }}
                  />
                ))}
              </View>
              <View style={{ marginTop: 10 }}>
                {breakdown.map((c, i) => {
                  const budget =
                    c.id === "more"
                      ? undefined
                      : budgets.find((b) => b.category === c.id);
                  const over = budget ? c.amount > budget.amount : false;
                  return (
                    <Tap
                      key={c.id}
                      testID={`breakdown-${c.id}`}
                      onPress={() =>
                        router.push(
                          c.id === "more"
                            ? `/transactions?month=${month}`
                            : `/transactions?category=${c.id}&month=${month}`,
                        )
                      }
                      haptic="none"
                      scaleTo={0.99}
                      accessibilityLabel={c.label}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 12,
                        paddingVertical: 10,
                      }}
                    >
                      <View
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 4,
                          backgroundColor: `${t.accent}${shade(i, breakdown.length)}`,
                        }}
                      />
                      <Text
                        variant="body"
                        style={{ flex: 1 }}
                        numberOfLines={1}
                      >
                        {c.label}
                      </Text>
                      <Text
                        variant="caption"
                        tone={over ? "accent" : "tertiary"}
                      >
                        {budget
                          ? over
                            ? "over budget"
                            : `of ${hide ? "••••" : formatMoney(budget.amount)}`
                          : `${Math.round((c.amount / spend.total) * 100)}%`}
                      </Text>
                      <Money
                        amount={c.amount}
                        variant="bodyStrong"
                        style={{ minWidth: 84, textAlign: "right" }}
                      />
                    </Tap>
                  );
                })}
              </View>
            </>
          ) : null}

    </>
  );

  return (
    <ListScreen
      tabBar
      aside={summary}
      art="flow"
      artHeight={300}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={refresh}
          tintColor={t.ink}
        />
      }
      data={rows}
      keyExtractor={(r) => r.key}
      getItemType={(r) => r.kind}
      renderItem={({ item: r }) =>
        r.kind === "day" ? <DayHeader at={r.at} /> : <FeedRow item={r.item} />
      }
      top={
        <View>
          {/* top bar */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              height: 44,
            }}
          >
            {desktop ? <View /> : <Mark />}
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 10 }}
            >
              {!online ? (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingHorizontal: 12,
                    height: 30,
                    borderRadius: radius.pill,
                    backgroundColor: t.scrim,
                  }}
                >
                  <Ionicons name="cloud-offline" size={14} color={t.ink} />
                  <Text
                    variant="caption"
                    style={{ fontFamily: fonts.textBold }}
                  >
                    Offline
                  </Text>
                </View>
              ) : null}
              <Tap
                onPress={() => usePrefs.getState().set({ hideAmounts: !hide })}
                haptic="select"
                accessibilityLabel="Hide amounts"
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  backgroundColor: t.scrim,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Ionicons
                  name={hide ? "eye-off" : "eye"}
                  size={19}
                  color={t.ink}
                />
              </Tap>
              <Tap
                onPress={() => router.push("/me")}
                accessibilityLabel="Profile"
              >
                <Avatar name={profile?.name ?? "?"} size={40} />
              </Tap>
            </View>
          </View>

          {/* hero: "Spent in ‹ December ›", the figure, one quiet line of context */}
          <View key={month} style={{ alignItems: "center", marginTop: 20 }}>
            <Animated.View
              entering={rise(0, 24)}
              style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
            >
              <Text variant="body" tone="secondary">
                Spent in
              </Text>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  height: 34,
                  borderRadius: radius.pill,
                  backgroundColor: t.scrim,
                  borderWidth: 1,
                  borderColor: t.border,
                }}
              >
                <Tap
                  testID="month-prev"
                  onPress={() => month > oldest && go(-1)}
                  disabled={month <= oldest}
                  haptic="select"
                  accessibilityLabel="Previous month"
                  style={{
                    width: 34,
                    height: 34,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: month <= oldest ? 0.3 : 1,
                  }}
                >
                  <Ionicons name="chevron-back" size={16} color={t.ink} />
                </Tap>
                <Text
                  variant="label"
                  style={{
                    fontFamily: fonts.textBold,
                    minWidth: 84,
                    textAlign: "center",
                  }}
                >
                  {isCurrent ? monthName : monthLabel(month)}
                </Text>
                <Tap
                  testID="month-next"
                  onPress={() => !isCurrent && go(1)}
                  disabled={isCurrent}
                  haptic="select"
                  accessibilityLabel="Next month"
                  style={{
                    width: 34,
                    height: 34,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: isCurrent ? 0.3 : 1,
                  }}
                >
                  <Ionicons name="chevron-forward" size={16} color={t.ink} />
                </Tap>
              </View>
            </Animated.View>
            <Animated.View entering={rise(1, 32)}>
              <Money
                amount={spend.total}
                variant="hero"
                tone="accent"
                decimals="never"
                count
                style={{ textAlign: "center", marginTop: 10 }}
              />
            </Animated.View>
            <Animated.View entering={fadeBody(700)}>
              <Text
                variant="label"
                tone="tertiary"
                style={{ textAlign: "center", marginTop: 4 }}
              >
                {body ??
                  (spend.total
                    ? `across ${spendCount} spend${spendCount === 1 ? "" : "s"}`
                    : "nothing yet")}
              </Text>
            </Animated.View>
          </View>

          {asideShown ? null : summary}

          {/* every transaction, newest first */}
          {feed.length > 0 && monthFeed.length === 0 ? (
            <Empty
              title={`Nothing in ${monthName}`}
              body="No spends or group bills this month."
            />
          ) : feed.length === 0 ? (
            <Empty
              title="No spends yet"
              body="Connect your mail and card and UPI spends show up here on their own. Or add one by hand."
              action={
                <View style={{ flexDirection: "row", gap: 10 }}>
                  <Button
                    title="Connect mail"
                    size="md"
                    onPress={() => router.push("/mail")}
                  />
                  <Button
                    title="Add a spend"
                    size="md"
                    variant="secondary"
                    onPress={() => router.push("/txn/new")}
                  />
                </View>
              }
            />
          ) : (
            <View style={{ marginTop: 8 }}>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginTop: 28,
                }}
              >
                <Text variant="eyebrow" tone="accent">
                  Transactions
                </Text>
                <Tap
                  testID="search"
                  onPress={() => router.push(`/transactions?month=${month}`)}
                  haptic="select"
                  accessibilityLabel="Search transactions"
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    height: 34,
                    paddingHorizontal: 12,
                    borderRadius: radius.pill,
                    backgroundColor: t.surface,
                  }}
                >
                  <Ionicons name="search" size={15} color={t.ink} />
                  <Text variant="label">Search</Text>
                </Tap>
              </View>
            </View>
          )}
        </View>
      }
    />
  );
}
