import { queryDb } from "@livestore/livestore";
import { categoryOf, formatMoney } from "@splitter/core";
import { groupTables } from "@splitter/schema";
import { router, useLocalSearchParams } from "expo-router";
import { Suspense, useMemo, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import Animated from "react-native-reanimated";

import { ActivityRow } from "../../../../features/rows.tsx";
import { shareInvite } from "../../../../features/invite.ts";
import { monthKey, monthLabel } from "../../../../lib/dates.ts";
import { useGroupSummary } from "../../../../lib/hub.tsx";
import { usePrefs } from "../../../../lib/prefs.ts";
import { useGroupStore } from "../../../../lib/stores.ts";
import { fonts, useTheme } from "../../../../theme/index.tsx";
import { GroupCover } from "../../../../ui/art.tsx";
import { useAsideColumn, useDesktopPage } from "../../../../ui/desktop.tsx";
import { Header, ListScreen, Money, Screen } from "../../../../ui/layout.tsx";
import { fadeBody, rise } from "../../../../ui/motion.ts";
import {
  Avatar,
  Button,
  Divider,
  Empty,
  IconButton,
  SectionHeader,
  Segmented,
  Tap,
  hoverWash,
  Text,
} from "../../../../ui/primitives.tsx";

const expenses$ = queryDb(
  groupTables.expenses.where({ deletedAt: null }).orderBy("spentAt", "desc"),
  { label: "groupExpenses" },
);
const splits$ = queryDb(groupTables.splits, { label: "groupSplits" });
const groupInfo$ = queryDb(groupTables.info.first(), {
  label: "groupScreenInfo",
});
const settlements$ = queryDb(
  groupTables.settlements
    .where({ deletedAt: null })
    .orderBy("settledAt", "desc"),
  { label: "groupSettlements" },
);

export default function GroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <Suspense
      fallback={<ActivityIndicator style={{ flex: 1 }} color="#8FB6FF" />}
    >
      <GroupDetail id={id!} />
    </Suspense>
  );
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** Ledger-style leading date: day in the display face, month below. */
const DateBlock = ({ at }: { at: number }) => {
  const d = new Date(at);
  return (
    <View style={{ width: 40, alignItems: "center" }}>
      <Text
        variant="heading"
        style={{ fontFamily: fonts.hero, fontSize: 22, lineHeight: 24 }}
      >
        {d.getDate()}
      </Text>
      <Text variant="caption" tone="secondary" style={{ fontSize: 11.5 }}>
        {MONTHS[d.getMonth()]}
      </Text>
    </View>
  );
};

const listNames = (names: string[]) =>
  names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

const GroupDetail = ({ id }: { id: string }) => {
  const t = useTheme();
  const store = useGroupStore(id);
  const summary = useGroupSummary(id);
  const expenses = store.useQuery(expenses$);
  const splits = store.useQuery(splits$);
  const settlements = store.useQuery(settlements$);
  const groupCreator = store.useQuery(groupInfo$)?.createdBy;
  const hide = usePrefs((s) => s.hideAmounts);
  const [tabState, setTab] = useState<"expenses" | "balances" | "activity">(
    "expenses",
  );
  const asideColumn = useAsideColumn();
  const desktopPage = useDesktopPage();
  const asideShown = asideColumn && desktopPage;
  const tab = asideShown && tabState === "balances" ? "expenses" : tabState;

  const members = summary?.members ?? [];
  const me = summary?.myMemberId ?? null;
  const currency = summary?.currency ?? "INR";
  const nameOf = (mid: string) =>
    mid === me ? "You" : (members.find((m) => m.id === mid)?.name ?? "Someone");
  const lower = (s: string) => (s === "You" ? "you" : s);

  const byExpense = useMemo(() => {
    const map = new Map<
      string,
      {
        payers: { memberId: string; amount: number }[];
        myShare: number;
        involved: boolean;
      }
    >();
    for (const s of splits) {
      const e = map.get(s.expenseId) ?? {
        payers: [],
        myShare: 0,
        involved: false,
      };
      if (s.memberId === me) e.involved = true;
      if (s.role === "payer")
        e.payers.push({ memberId: s.memberId, amount: s.amount });
      else if (s.memberId === me) e.myShare = s.amount;
      map.set(s.expenseId, e);
    }
    return map;
  }, [splits, me]);

  const feed = useMemo(() => {
    const items = [
      ...expenses.map((e) => ({ kind: "expense" as const, at: e.spentAt, e })),
      ...settlements.map((s) => ({
        kind: "settlement" as const,
        at: s.settledAt,
        s,
      })),
    ].sort((a, b) => b.at - a.at);
    const out: ({ kind: "month"; key: string } | (typeof items)[number])[] = [];
    let last = "";
    for (const it of items) {
      const m = monthKey(it.at);
      if (m !== last) out.push({ kind: "month", key: m });
      last = m;
      out.push(it);
    }
    return out;
  }, [expenses, settlements]);

  if (!summary) return <Header title="" />;

  const net = summary.myNet;
  const active = members.filter((m) => !m.removedAt);
  const owedBy = summary.debts
    .filter((d) => d.to === me)
    .map((d) => nameOf(d.from));
  const oweTo = summary.debts
    .filter((d) => d.from === me)
    .map((d) => nameOf(d.to));
  const body =
    net > 0
      ? `${listNames(owedBy)} ${owedBy.length === 1 ? "owes" : "owe"} you`
      : net < 0
        ? `You owe ${listNames(oweTo)}`
        : summary.totalSpend
          ? "Every rupee is accounted for"
          : "Add the first expense";

  const renderItem = ({
    item: it,
    index: i,
  }: {
    item: (typeof feed)[number];
    index: number;
  }) => {
    if (it.kind === "month")
      return (
        <Text
          key={it.key}
          variant="eyebrow"
          tone="accent"
          style={{ marginTop: 24, marginBottom: 4 }}
        >
          {monthLabel(it.key)}
        </Text>
      );
    if (it.kind === "settlement") {
      const s = it.s;
      return (
        <View>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 14,
              paddingVertical: 12,
            }}
          >
            <DateBlock at={s.settledAt} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="bodyStrong" numberOfLines={1}>
                {nameOf(s.fromMember)} paid {lower(nameOf(s.toMember))}
              </Text>
              <Text variant="caption" tone="secondary">
                Settled up ·{" "}
                {s.method === "upi"
                  ? "UPI"
                  : s.method === "cash"
                    ? "Cash"
                    : s.method}
              </Text>
            </View>
            <Money amount={s.amount} currency={s.currency} tone="secondary" />
          </View>
        </View>
      );
    }
    const e = it.e;
    const info = byExpense.get(e.id);
    const cat = categoryOf(e.category);
    const iPaid = info?.payers.find((p) => p.memberId === me)?.amount ?? 0;
    const mine = iPaid - (info?.myShare ?? 0);
    const payerNames = (info?.payers ?? [])
      .map((p) => nameOf(p.memberId))
      .join(", ");
    return (
      <View>
        <Tap
          testID={`expense-${e.description}`}
          // Straight into the editor when the server would accept a change (creator, anyone in it,
          // or the group creator); otherwise the read-only breakdown.
          onPress={() =>
            router.push(
              me &&
                (e.createdBy === me || info?.involved || groupCreator === me)
                ? `/expense/new?groupId=${id}&expenseId=${e.id}`
                : `/expense/${id}/${e.id}`,
            )
          }
          haptic="none"
          scaleTo={desktopPage ? 1 : 0.99}
          hoverFill={desktopPage ? hoverWash(t.scheme) : undefined}
          hoverInset={12}
          accessibilityLabel={e.description}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 14,
              paddingVertical: 12,
            }}
          >
            <DateBlock at={e.spentAt} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="bodyStrong" numberOfLines={1}>
                {e.description}
              </Text>
              <Text variant="caption" tone="secondary" numberOfLines={1}>
                {payerNames} paid{" "}
                {hide ? "••••" : formatMoney(e.amount, e.currency)} ·{" "}
                {cat.label}
              </Text>
            </View>
            <View style={{ alignItems: "flex-end", gap: 1 }}>
              {mine === 0 ? (
                <Text variant="caption" tone="tertiary">
                  not involved
                </Text>
              ) : (
                <>
                  <Text
                    variant="caption"
                    tone={mine > 0 ? "accent" : "secondary"}
                  >
                    {mine > 0 ? "you lent" : "you borrowed"}
                  </Text>
                  <Money
                    amount={Math.abs(mine)}
                    currency={e.currency}
                    tone={mine > 0 ? "accent" : "primary"}
                  />
                </>
              )}
            </View>
          </View>
        </Tap>
      </View>
    );
  };

  // who owes whom: a tab on phones, the side panel on wide desktop windows
  const balances = (
            <View style={{ marginTop: 12 }}>
              {members
                .filter(
                  (m) => !m.removedAt || (summary.withMe[m.id] ?? 0) !== 0,
                )
                .map((m, i) => {
                  const bal = summary.debts.reduce(
                    (s, d) =>
                      s +
                      (d.to === m.id
                        ? d.amount
                        : d.from === m.id
                          ? -d.amount
                          : 0),
                    0,
                  );
                  return (
                    <Animated.View key={m.id} entering={rise(i)}>
                      {i > 0 ? <Divider inset={54} /> : null}
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 14,
                          paddingVertical: 12,
                        }}
                      >
                        <Avatar name={m.name} size={40} />
                        <View style={{ flex: 1 }}>
                          <Text variant="bodyStrong">{nameOf(m.id)}</Text>
                          {m.userId ? null : (
                            <Text variant="caption" tone="secondary">
                              Not on Splitter yet
                            </Text>
                          )}
                        </View>
                        <Text
                          variant="label"
                          tone={
                            bal > 0
                              ? "accent"
                              : bal < 0
                                ? "primary"
                                : "tertiary"
                          }
                          style={{ fontVariant: ["tabular-nums"] }}
                        >
                          {bal === 0
                            ? "settled"
                            : `${bal > 0 ? "gets back" : m.id === me ? "owe" : "owes"} ${hide ? "••••" : formatMoney(Math.abs(bal), currency)}`}
                        </Text>
                      </View>
                    </Animated.View>
                  );
                })}
              <SectionHeader
                title={
                  summary.simplify
                    ? "Fewest payments to settle"
                    : "Who pays whom"
                }
              />
              {summary.debts.length === 0 ? (
                <Text variant="body" tone="secondary">
                  Nobody owes anybody.
                </Text>
              ) : (
                summary.debts.map((d, i) => {
                  const mine = d.from === me || d.to === me;
                  return (
                    <View key={`${d.from}-${d.to}`}>
                      {i > 0 ? <Divider /> : null}
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 12,
                          paddingVertical: 14,
                        }}
                      >
                        <View style={{ flex: 1, gap: 2 }}>
                          <Text variant="bodyStrong" numberOfLines={1}>
                            {nameOf(d.from)} → {lower(nameOf(d.to))}
                          </Text>
                          <Money
                            amount={d.amount}
                            currency={currency}
                            variant="subheading"
                            tone={d.to === me ? "accent" : "primary"}
                          />
                        </View>
                        {mine ? (
                          <Button
                            title="Settle"
                            size="sm"
                            variant={d.from === me ? "primary" : "secondary"}
                            onPress={() =>
                              router.push(
                                `/group/${id}/settle?from=${d.from}&to=${d.to}&amount=${d.amount}`,
                              )
                            }
                          />
                        ) : null}
                      </View>
                    </View>
                  );
                })
              )}
            </View>
  );

  return (
    <ListScreen
      art="flow"
      artHeight={400}
      aside={
        <>
          <Text variant="eyebrow" tone="accent">
            Balances
          </Text>
          {balances}
        </>
      }
      header={
        <Header
          title=""
          right={
            <IconButton
              icon="settings-outline"
              label="Group settings"
              testID="group-settings"
              onPress={() => router.push(`/group/${id}/settings`)}
            />
          }
        />
      }
      data={tab === "expenses" ? feed : []}
      keyExtractor={(it) =>
        it.kind === "month"
          ? it.key
          : it.kind === "settlement"
            ? it.s.id
            : it.e.id
      }
      getItemType={(it) => it.kind}
      renderItem={renderItem}
      top={
        <View>
          <Animated.View
            entering={rise(0, 48)}
            style={{ alignItems: "center", gap: 12, marginTop: 4 }}
          >
            <GroupCover id={id} name={summary.name} size={84} />
            <View style={{ alignItems: "center", gap: 2 }}>
              <Text variant="title" style={{ textAlign: "center" }}>
                {summary.name}
              </Text>
              <Text variant="caption" tone="secondary">
                {active.length} people ·{" "}
                {hide
                  ? "••••"
                  : formatMoney(summary.totalSpend, currency, {
                      compact: true,
                    })}{" "}
                spent
              </Text>
            </View>
          </Animated.View>

          <View style={{ alignItems: "center", marginTop: 40 }}>
            <Animated.View entering={rise(1, 48)}>
              <Text
                variant="title"
                tone="accent"
                style={{ textAlign: "center" }}
              >
                {net === 0 ? "All square" : net > 0 ? "You’re owed" : "You owe"}
              </Text>
            </Animated.View>
            {net !== 0 ? (
              <Animated.View entering={rise(2, 48)}>
                <Money
                  amount={Math.abs(net)}
                  currency={currency}
                  variant="hero"
                  tone="accent"
                  count
                />
              </Animated.View>
            ) : null}
            <Animated.View entering={fadeBody(800)}>
              <Text
                variant="body"
                tone="secondary"
                style={{ textAlign: "center", marginTop: 4 }}
              >
                {body}
              </Text>
            </Animated.View>
          </View>

          <Animated.View
            entering={rise(3)}
            style={{
              flexDirection: "row",
              gap: 8,
              marginTop: 24,
              justifyContent: "center",
            }}
          >
            <Button
              testID="group-add-expense"
              title="Add expense"
              icon="add"
              size="md"
              onPress={() => router.push(`/expense/new?groupId=${id}`)}
            />
            <Button
              testID="group-settle"
              title="Settle"
              size="md"
              variant="secondary"
              onPress={() => router.push(`/group/${id}/settle`)}
            />
            <IconButton
              testID="group-invite"
              icon="person-add"
              label="Invite"
              size={44}
              tone="solid"
              onPress={() => shareInvite(id, summary.name)}
            />
          </Animated.View>

          <View style={{ marginTop: 32, marginBottom: 4 }}>
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: "expenses", label: "Expenses" },
                ...(asideShown ? [] : [{ value: "balances" as const, label: "Balances" }]),
                { value: "activity", label: "Activity" },
              ]}
            />
          </View>

          {tab === "expenses" && feed.length === 0 ? (
            <Empty
              title="No expenses yet"
              body="Add the first one, or swipe a card spend on Home to split it here."
            />
          ) : null}
          {tab === "balances" && !asideShown ? balances : null}

          {tab === "activity" ? (
            <View style={{ marginTop: 8 }}>
              {summary.activity.map((a, i) => (
                <Animated.View key={a.id} entering={rise(i)}>
                  {i > 0 ? <Divider inset={50} /> : null}
                  <ActivityRow
                    a={a}
                    members={members}
                    myMemberId={me}
                    currency={currency}
                  />
                </Animated.View>
              ))}
            </View>
          ) : null}
        </View>
      }
    />
  );
};
