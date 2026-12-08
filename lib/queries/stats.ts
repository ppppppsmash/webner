import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { LocalizedText } from "@/lib/i18n/locales";
import { STATS_TIME_ZONE } from "@/lib/view-stats";

/** Periods the dashboard can show, in days (today included). */
export const STATS_PERIODS = [7, 30, 90] as const;
export type StatsPeriod = (typeof STATS_PERIODS)[number];
export const STATS_DAYS: StatsPeriod = 30;

export function parseStatsPeriod(value: string | undefined): StatsPeriod {
  const days = Number(value);
  return (STATS_PERIODS as readonly number[]).includes(days) ? (days as StatsPeriod) : STATS_DAYS;
}

const today = sql`(now() at time zone ${STATS_TIME_ZONE})::date`;

export type DailyViews = { day: string; views: number };
export type ProductRank = { id: string; slug: string; name: LocalizedText; views: number; shopClicks: number };

type Totals = {
  /** Page views today */
  today: number;
  /** Page views of the period, and of the same number of days before it */
  views: number;
  previousViews: number;
  /** Product pages opened in the period (once per visit and product) */
  productViews: number;
  /** Clicks on a link to the shop in the period, and in the period before */
  shop: number;
  previousShop: number;
};

/**
 * Visits of the public site for the management dashboard over the last `days` days:
 * totals (with the period before, for comparison), one number per day, product ranking, languages.
 */
export async function getViewStats(days: StatsPeriod = STATS_DAYS) {
  const inPeriod = sql`day > ${today} - ${days}::int`;
  const [totals, daily, products, locales] = await Promise.all([
    db.execute<Totals>(sql`
      select
        coalesce(sum(count) filter (where kind = 'page' and day = ${today}), 0)::int as today,
        coalesce(sum(count) filter (where kind = 'page' and ${inPeriod}), 0)::int as views,
        coalesce(sum(count) filter (where kind = 'page' and not ${inPeriod}), 0)::int as "previousViews",
        coalesce(sum(count) filter (where kind = 'product' and ${inPeriod}), 0)::int as "productViews",
        coalesce(sum(count) filter (where kind = 'shop' and ${inPeriod}), 0)::int as shop,
        coalesce(sum(count) filter (where kind = 'shop' and not ${inPeriod}), 0)::int as "previousShop"
      from view_stats
      where day > ${today} - ${days * 2}::int
    `),
    // Every day of the period, also the ones without a visit.
    db.execute<DailyViews>(sql`
      select to_char(d.day, 'YYYY-MM-DD') as day, coalesce(sum(v.count), 0)::int as views
      from generate_series(${today} - (${days}::int - 1), ${today}, interval '1 day') as d(day)
      left join view_stats v on v.day = d.day::date and v.kind = 'page'
      group by d.day
      order by d.day
    `),
    db.execute<ProductRank>(sql`
      select p.id, p.slug, p.name,
        coalesce(sum(v.count) filter (where v.kind = 'product'), 0)::int as views,
        coalesce(sum(v.count) filter (where v.kind = 'shop'), 0)::int as "shopClicks"
      from view_stats v
      join products p on p.id::text = v.ref
      where v.day > ${today} - ${days}::int and v.kind in ('product', 'shop')
      group by p.id
      order by views desc, "shopClicks" desc, p.slug
      limit 10
    `),
    db.execute<{ locale: string; views: number }>(sql`
      select locale, sum(count)::int as views
      from view_stats
      where kind = 'page' and day > ${today} - ${days}::int
      group by locale
      order by views desc
    `),
  ]);
  return {
    totals: totals[0] ?? { today: 0, views: 0, previousViews: 0, productViews: 0, shop: 0, previousShop: 0 },
    daily: [...daily],
    products: [...products],
    locales: [...locales],
  };
}
