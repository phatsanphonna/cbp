export function matchesAlertFilters(
  alert: { severity: string; detectedDate: string },
  severity: string,
  from: string,
  to: string,
) {
  return (severity === 'all' || alert.severity === severity)
    && (!from || alert.detectedDate >= from)
    && (!to || alert.detectedDate <= to);
}

export function matchesAlert(
  alert: { message: string; target: string; severity: string },
  search: string,
) {
  const query = search.trim().toLowerCase();
  return [alert.message, alert.target, alert.severity].some((value) =>
    value.toLowerCase().includes(query),
  );
}
