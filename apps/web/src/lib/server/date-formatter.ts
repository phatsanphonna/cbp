const dateOptions: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'shortOffset',
};
const defaultDateFormatter = new Intl.DateTimeFormat('en-GB', {
  ...dateOptions,
  timeZone: 'Asia/Bangkok',
});

const relativeFormatter = new Intl.RelativeTimeFormat('en-GB', { numeric: 'auto' });
const relativeUnits = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
] as const;

export function relativeTime(date: Date, now = Date.now()) {
  const seconds = (date.getTime() - now) / 1000;
  for (const [unit, size] of relativeUnits) {
    if (Math.abs(seconds) >= size) return relativeFormatter.format(Math.trunc(seconds / size), unit);
  }
  return 'just now';
}

export function dateFormatter(timeZone: string | undefined) {
  if (!timeZone || timeZone.length > 100) return defaultDateFormatter;
  try {
    return new Intl.DateTimeFormat('en-GB', { ...dateOptions, timeZone });
  } catch {
    return defaultDateFormatter;
  }
}
