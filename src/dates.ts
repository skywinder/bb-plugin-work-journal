export type Clock = { zone: string; cutoff: string; recap: string };
export type Era = Clock & { since: number };
export function add(day: string, n: number) {
  return new Date(Date.parse(day + "T12:00Z") + n * 86400000)
    .toISOString()
    .slice(0, 10);
}
export function monday(day: string) {
  return add(day, -((new Date(day + "T12:00Z").getUTCDay() + 6) % 7));
}
const formats = new Map<string, Intl.DateTimeFormat>();
export function wall(at: number, zone: string) {
  if (!formats.has(zone))
    formats.set(
      zone,
      new Intl.DateTimeFormat("sv-SE", {
        timeZone: zone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }),
    );
  const [date, time] = formats.get(zone)!.format(at).split(" ");
  return { date, time };
}
export function reportingDay(at: number, c: Clock) {
  const { date, time } = wall(at, c.zone);
  return time < c.cutoff ? add(date, -1) : date;
}
export function dateAt(at: number, eras: Era[]) {
  return reportingDay(at, eras.findLast((e) => e.since <= at) ?? eras[0]);
}
// Find the first matching wall minute. A missing spring-forward minute rolls
// forward, and a repeated autumn minute is issued only once.
export function due(day: string, c: Clock) {
  const date = c.recap < c.cutoff ? add(day, 1) : day;
  const target = date + " " + c.recap;
  const base = Date.parse(date + "T" + c.recap + "Z");
  let low = base - 18 * 3600000,
    high = base + 18 * 3600000;
  while (high - low > 60000) {
    const mid = Math.floor((low + high) / 120000) * 60000;
    const v = wall(mid, c.zone);
    if (v.date + " " + v.time >= target) high = mid;
    else low = mid;
  }
  for (const shift of [120, 90, 60, 30]) {
    const earlier = high - shift * 60000;
    const v = wall(earlier, c.zone);
    if (v.date + " " + v.time === target) return earlier;
  }
  return high;
}
