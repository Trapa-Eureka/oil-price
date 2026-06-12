/* Web Push for price alerts.

   Subscriptions live in Supabase (push_subs); dispatch runs right after the
   weekly data refresh (called by scripts/weekly_update.sh with CRON_SECRET),
   because weekly DOE rotation is the only moment prices change in bulk. */
import { promises as fs } from "fs";
import path from "path";
import webpush from "web-push";
import { db } from "./reports";

let configured = false;
function vapid(): boolean {
  if (configured) return true;
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  webpush.setVapidDetails("mailto:1982gaya@gmail.com", pub, priv);
  configured = true;
  return true;
}

export interface AlertSub {
  endpoint: string;
  p256dh: string;
  auth: string;
  station: string;
  fuel: string;
  target: number;
  name?: string;
}

export async function saveSub(sub: AlertSub) {
  const client = db();
  if (!client) throw new Error("storage not configured");
  const { error } = await client
    .from("push_subs")
    .upsert(sub, { onConflict: "endpoint,station,fuel" });
  if (error) throw new Error(`push sub failed: ${error.message}`);
}

export async function removeSub(endpoint: string, station: string, fuel: string) {
  const client = db();
  if (!client) return;
  await client.from("push_subs").delete()
    .eq("endpoint", endpoint).eq("station", station).eq("fuel", fuel);
}

/* effective price for a station+fuel: latest report, else the area band low */
async function priceIndex() {
  const root = process.cwd();
  const prices = JSON.parse(
    await fs.readFile(path.join(root, "public/data/prices.json"), "utf-8"));
  const stations = JSON.parse(
    await fs.readFile(path.join(root, "public/data/stations.json"), "utf-8"));
  const areaOf = new Map<string, string>(
    stations.filter((s: any) => s.area).map((s: any) => [s.id, s.area]));
  return (station: string, fuel: string): number | null => {
    const area = prices.areas[areaOf.get(station) || ""];
    const overall = area?.products?.[fuel]?.overall;
    return overall ? overall[0] : null;
  };
}

export async function dispatch(summary: Record<string, Record<string, any>>) {
  const client = db();
  if (!client || !vapid()) throw new Error("push not configured");
  const { data: subs, error } = await client.from("push_subs").select("*").limit(10000);
  if (error) throw new Error(error.message);
  const bandLow = await priceIndex();
  let sent = 0, removed = 0;
  for (const s of subs || []) {
    const rep = summary[s.station]?.[s.fuel];
    const price = rep?.price ?? bandLow(s.station, s.fuel);
    if (price == null || price > Number(s.target)) continue;
    const payload = JSON.stringify({
      title: `${s.name || "Station"}: ₱${price.toFixed(2)}`,
      body: `${s.fuel} is at or below your ₱${Number(s.target).toFixed(2)} alert.`,
      url: `/?station=${encodeURIComponent(s.station)}&fuel=${encodeURIComponent(s.fuel)}`,
    });
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
      );
      sent++;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) {
        await client.from("push_subs").delete().eq("id", s.id);
        removed++;
      }
    }
  }
  return { subs: subs?.length || 0, sent, removed };
}
